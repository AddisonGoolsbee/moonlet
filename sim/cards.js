// Proves what each upgrade card does, in process on the simulator clock: players join and act through the server's own message handlers, and every check reads what the server did or sent.
import {
  R, TICK_MS, ABILITY, AIR_DODGE, CARDS, CARD_BY_ID, CLASSES, CLASS_KEYS, CRITTERS, SHOT_KIND, cardText, deriveStats, noSlows, paceOf, shotPosition, sizeOf,
} from '../shared/world.js';
import { PLAYER_ROW, PLAYER_FLAG, decodeFlags } from '../shared/protocol.js';
import { ARGV, option } from '../server/config.js';
import { clock, players, critters, shots, zones, conns, arena } from '../server/state.js';
import { nodes, lm, heightAt, dist as gap, dot, cross, unit as norm, tangent, advance } from '../server/planet.js';
import { simulate, removePlayer, untouchable, shielded } from '../server.js';
import { onMessage } from '../server/net.js';
import { refreshStats, setProgress, refreshEvo } from '../server/progression.js';
import { spawnCritter, removeCritter, populateCritters } from '../server/critters.js';
import { endShot, reachOf } from '../server/shots.js';
import { addBot } from '../server/bots.js';

const SURVEY_BOTS = 10;
const ARENA_CLEAR = 40;
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const pct = (v) => `${Math.round(v * 100)}%`;
const flagValue = (name) => (ARGV.includes(`--${name}`) ? (option(name)?.startsWith('--') ? '' : option(name) ?? '') : undefined);

const now = () => clock.ms;
function tick(n = 1) {
  for (let i = 0; i < n; i++) {
    clock.ms += TICK_MS;
    simulate(clock.ms, TICK_MS / 1000);
  }
}
const wait = (seconds) => tick(Math.round((seconds * 1000) / TICK_MS));

function listen(onSent) {
  const conn = { ws: { bufferedAmount: 0, send: (text) => onSent(JSON.parse(text)) }, player: null, visitor: 0, tour: null };
  conns.add(conn);
  return conn;
}

class Seat {
  constructor(name) {
    this.log = [];
    this.conn = listen((m) => (m.t === 's' ? (this.snap = m) : this.log.push(m)));
    this.say({ t: 'join', name });
    this.pl = this.conn.player;
    this.id = this.pl.id;
  }
  say(m) { onMessage(this.conn, JSON.stringify(m)); }
  since(mark, t) { return this.log.slice(mark).filter((m) => m.t === t); }
  get me() { return this.log.findLast((m) => m.t === 'me'); }
  flags() { return decodeFlags(PLAYER_FLAG, this.snap.p.find((row) => row[PLAYER_ROW.id] === this.id)[PLAYER_ROW.flags]); }
}

const SHOT_FIELDS = ['id', 'owner', 'x', 'y', 'z', 'dx', 'dy', 'dz', 'sp', 'rg', 'r', 't0', 'kind', 'flags', 'lift', 'h0', 'damage', 'splash', 'tag'];
const shotRow = (row) => Object.fromEntries(SHOT_FIELDS.map((key, i) => [key, row[i]]));

const awayFromPlaces = (p) => gap(p, lm.crown) > 45 && gap(p, lm.volcano) > 40 && gap(p, lm.springs) > 20 && lm.holes.every((h) => gap(p, h) > 12) && lm.geysers.every((g) => gap(p, g) > 8);

function findArena() {
  for (let i = 0; i < 30000; i++) {
    const y = Math.random() * 2 - 1, phi = Math.random() * Math.PI * 2, s = Math.sqrt(1 - y * y), p = [s * Math.cos(phi), y, s * Math.sin(phi)];
    if (heightAt(p) < 0.5 || !awayFromPlaces(p)) continue;
    const side = tangent(p, Math.abs(p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]), fwd = cross(side, p);
    const dry = [4, 8, 12, 16].every((reach) => Array.from({ length: 12 }, (_, k) => (k * Math.PI) / 6).every((turn) => heightAt(norm(p.map((v, j) => v + ((fwd[j] * Math.cos(turn) + side[j] * Math.sin(turn)) * reach) / R))) > 0.3));
    if (!dry) continue;
    for (const node of nodes) if (gap(p, node.p) < ARENA_CLEAR) Object.assign(node, { hp: 0, respawnAt: Infinity });
    return { p, fwd, side };
  }
  throw new Error('no dry open ground in this world');
}

let spot, fwd, side, at, where, BENCH, A, B;
const dummyDef = (type, extra) => ({ ...CRITTERS[type], hp: 1000, xp: 0, touch: 0, ...extra });
const still = (p, hp = 1000, extra) => ({ type: 'shard', p, hp, extra: { def: dummyDef('shard', extra) } });
const loose = (p, hp = 1000) => ({ type: 'blob', p, hp, extra: { def: dummyDef('blob', { sense: 0 }) } });
const chaser = (p) => ({ type: 'blob', p, hp: 1000, extra: { def: dummyDef('blob', { touch: CRITTERS.blob.touch }) } });

function clear() {
  for (const critter of [...critters.values()]) removeCritter(critter, 0);
  for (const shot of [...shots.values()]) endShot(shot, reachOf(shot, now()), 0);
  zones.clear();
}

function spawn(list) {
  return list.map(({ type, p, hp, extra }) => {
    const critter = spawnCritter(type, norm(p), extra);
    critter.hp = hp;
    return critter.id;
  });
}

function dress(seat, cards = [], { cls = 'sprout', where = at(0), hp, level = 1, drones = true } = {}) {
  const pl = seat.pl;
  Object.assign(pl, { cls, level, cards, offer: null, pending: [], xp: 0, burn: null, slows: noSlows(), standSpent: false, flow: 0, fireAt: 0, volleys: 0, heat: 0, lastHurt: -Infinity, lastStomp: -Infinity });
  refreshStats(pl);
  setProgress(pl);
  refreshEvo(pl);
  if (!drones) pl.drones = [];
  pl.hp = pl.maxHp;
  Object.assign(pl, { p: norm(where), was: norm(where), f: tangent(where, fwd), protectedUntil: 0, air: null, y: 0, landAt: -Infinity });
  if (hp) Object.assign(pl, { hp, lastHurt: now(), hpDirty: true });
  tick();
}

function scene(cards, list = [], options) {
  clear();
  dress(A, cards, options);
  wait(0.15);
  return spawn(list);
}

let fireSeq = 0;
function fire(seat, { aim = fwd, e = 0, charge = 0 } = {}) {
  const mark = seat.log.length, n = ++fireSeq;
  seat.say({ t: 'fire', d: tangent(seat.pl.p, aim), e, c: charge, h: 0, n });
  const m = seat.since(mark, 'sh').find((m) => m.n === n && m.s[0][1] === seat.id);
  return m ? m.s.map(shotRow) : null;
}

const lossOf = (ids, full = 1000) => ids.map((id) => r2(full - (critters.get(id)?.hp ?? 0)));
const hpOf = (seat) => seat.pl.hp;

// Runs a player faster than any card allows, in small steps each tick, and records the ground the server accepted, which is the fastest it lets that player go.
function run(seat, seconds, { line = false, events = [] } = {}) {
  const STEP = 0.1, STEPS = 10, radius = 9, start = now(), track = [], pl = seat.pl, plan = [...events];
  let last = pl.p, walked = 0, heading = 1;
  while (now() - start < seconds * 1000) {
    while (plan.length && now() - start >= plan[0][0] * 1000) plan.shift()[1]();
    walked += gap(last, pl.p);
    last = pl.p;
    track.push({ at: now(), walked, flow: pl.flow, frost: Math.max(0, pl.slows.frost - now()), surging: seat.flags().surging });
    for (let i = 0; i < STEPS; i++) {
      const [x, y] = where(pl.p), turn = Math.atan2(y, x) + STEP / radius;
      if (line && (x > 20 || x < 6)) heading = x > 20 ? -1 : 1;
      const to = line ? at(x + heading * STEP) : at(radius * Math.cos(turn), radius * Math.sin(turn));
      seat.say({ t: 'm', d: [...to, ...tangent(to, to.map((v, j) => v - pl.p[j])), 0, 1] });
    }
    tick();
  }
  seat.say({ t: 'm', d: [...pl.p, ...fwd, 0, 0] });
  return track;
}

function speedIn(track, from, to) {
  const span = track.filter((sample) => sample.at >= from && sample.at <= to);
  return (span.at(-1).walked - span[0].walked) / ((span.at(-1).at - span[0].at) / 1000);
}

function pace(seat, { warm = 2.6, seconds = 8 } = {}) {
  const track = run(seat, warm + seconds);
  return speedIn(track, track[0].at + warm * 1000, Infinity);
}

// The height of a jump over time. `intents` are sent after the jump as [ms, bits].
function flight(seat, intents = [], held = 0) {
  const pl = seat.pl, mark = seat.log.length, samples = [], start = now(), plan = [...intents];
  seat.say({ t: 'm', d: [...pl.p, ...fwd, 1 | held, 0] });
  for (;;) {
    tick();
    const t = now() - start;
    if (plan.length && t >= plan[0][0]) seat.say({ t: 'm', d: [...pl.p, ...fwd, plan.shift()[1] | held, 0] });
    samples.push([t, pl.y, pl.air?.k === 0]);
    if (t > 150 && pl.y === 0) break;
    if (t > 6000) throw new Error('never landed');
  }
  const peak = Math.max(...samples.map(([, y]) => y)), top = samples.findIndex(([, y]) => y === peak);
  const falling = samples.slice(top).filter(([, y]) => y > 0.15 && y < peak - 0.1);
  const sink = falling.length > 1 ? (falling[0][1] - falling.at(-1)[1]) / ((falling.at(-1)[0] - falling[0][0]) / 1000) : NaN;
  return { peak, airtime: samples.at(-1)[0] / 1000, sink, glided: samples.some(([, , g]) => g), stomps: seat.since(mark, 'stomp').filter((m) => m.id === seat.id).length };
}

const results = [];
let card = '';
function check(what, ok, got) {
  results.push({ card, what, ok, got });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${card.padEnd(10)} ${what}: ${got}`);
}
const near = (got, want, tol = 0.03) => Math.abs(got - want) <= tol * Math.abs(want) + 1e-9;
const ratio = (what, got, was, want, tol) => check(what, near(got / was, want, tol), `${r2(got)} with the card, ${r2(was)} without, x${r2(got / was)} (text says x${r2(want)})`);

function stompLoss(cards, intents) {
  const ids = scene(cards, [still(at(0.1))]);
  const air = flight(A, intents);
  wait(0.15);
  return { ...air, loss: lossOf(ids)[0] };
}

const BASE = deriveStats('sprout', []);
const D = BASE.damage;
const RUN = BASE.moveSpeed * paceOf(sizeOf(1));

function volley(cards, options = {}) {
  scene(cards, [], options);
  return fire(A, options);
}

function fireRate(cards) {
  scene(cards);
  const mark = A.log.length;
  for (const end = now() + 10000; now() < end; tick()) A.say({ t: 'fire', d: fwd, e: 0, c: 0, h: 0, n: ++fireSeq });
  const times = A.since(mark, 'sh').filter((m) => m.s[0][1] === A.id).map((m) => m.s[0][11]);
  return (times.length - 1) / ((times.at(-1) - times[0]) / 1000);
}

function shell(cards) {
  const stats = deriveStats('lobber', []);
  const [id] = scene(cards, [loose(at(8))], { cls: 'lobber' });
  const before = critters.get(id).p;
  fire(A, { e: Math.acos(8 / stats.range) });
  let hit = null;
  for (let i = 0; i < 100 && !hit; i++) {
    tick();
    const c = critters.get(id);
    if (c.hp < 1000) hit = { hp: c.hp, p: c.p, frost: Math.max(0, c.slows.frost - now()), burning: c.burn !== null };
  }
  wait(3.4);
  const after = critters.get(id);
  return { hit: hit && r2(1000 - hit.hp), frost: hit?.frost ?? 0, lit: hit?.burning ?? false, moved: hit ? r2(gap(before, hit.p)) : 0, burnt: hit ? r2(hit.hp - after.hp) : 0 };
}

const copies = (id, n) => Array(n).fill(id);
const valueOf = (id, copy) => CARD_BY_ID[id].base - CARD_BY_ID[id].step * (copy - 1);
const stacked = (id, n) => Array.from({ length: n }, (_, i) => 1 + valueOf(id, i + 1)).reduce((a, b) => a * b, 1);

const TESTS = {
  heavy() {
    const [was] = volley([]), [one] = volley(['heavy']), [five] = volley(copies('heavy', 5));
    ratio('shot damage, 1 copy', one.damage, was.damage, 1.12);
    ratio('shot damage, 5 copies', five.damage, was.damage, stacked('heavy', 5));
    const boosted = stompLoss(['heavy', 'pound']), plain = stompLoss(['pound']);
    ratio('stomp damage with Ground Pound', boosted.loss, plain.loss, 1.12);
  },
  quick() {
    ratio('volleys per second the server accepts', fireRate(['quick']), fireRate([]), 1.12);
  },
  legs() {
    scene([], [], { where: at(9) });
    const was = pace(A);
    scene(['legs'], [], { where: at(9) });
    const one = pace(A);
    ratio('fastest run the server allows, units per s', one, was, 1.08);
    check('run speed stat sent to the client', near(A.me.stats.moveSpeed, BASE.moveSpeed * 1.08, 0.001), `${r2(A.me.stats.moveSpeed)} (base ${BASE.moveSpeed})`);
  },
  skin() {
    scene(['skin']);
    check('max health', A.me.maxHp === 230 && A.me.hp === 230, `${A.me.maxHp} (base 200, text says +15%)`);
  },
  sling() {
    const [was] = volley([]), [one] = volley(['sling']);
    ratio('shot speed', one.sp, was.sp, 1.12);
  },
  reach() {
    const [was] = volley([]), [one] = volley(['reach']);
    ratio('shot range', one.rg, was.rg, 1.12);
  },
  spring() {
    scene([]);
    const was = flight(A);
    scene(['spring']);
    const one = flight(A);
    check('jump height', near(one.peak / was.peak, 1.32, 0.03), `${r2(one.peak)} with the card, ${r2(was.peak)} without, x${r2(one.peak / was.peak)} (text says ${cardText('spring', 0)})`);
  },
  wind() {
    const healsAfter = (shooter, victim, aim) => {
      const mark = victim.log.length;
      fire(shooter, { aim });
      while (!victim.since(mark, 'hurt').some((m) => m.id === victim.id)) tick();
      const hurtAt = now();
      while (!victim.flags().healing) tick();
      return (now() - hurtAt) / 1000;
    };
    clear();
    dress(A, []);
    dress(B, [], { where: at(9) });
    const plain = healsAfter(A, B, fwd);
    dress(A, ['wind']);
    dress(B, [], { where: at(9) });
    const quick = healsAfter(B, A, fwd.map((v) => -v));
    check('seconds from a hit until healing starts', near(plain - quick, 2.25, 0.05), `${r2(quick)} with the card, ${r2(plain)} without, ${r2(plain - quick)} s sooner (text says ${cardText('wind', 0)})`);
  },
  big() {
    const [was] = volley([]), [one] = volley(['big']), [two] = volley(copies('big', 2));
    ratio('shot radius, 1 copy', one.r, was.r, 1.5);
    ratio('shot radius, 2 copies', two.r, was.r, stacked('big', 2));
  },
  twin() {
    const was = volley([]), one = volley(['twin']);
    const apart = one.length === 2 ? gap([one[0].x, one[0].y, one[0].z], [one[1].x, one[1].y, one[1].z]) : NaN;
    check('shots per volley', one.length === 2 && was.length === 1, `${one.length} with the card, ${was.length} without, ${r2(apart)} apart`);
    ratio('damage of each shot', one[0].damage, was[0].damage, 0.7);
    const ids = scene(['twin'], [still(at(8))]);
    fire(A);
    wait(0.6);
    const [hit] = lossOf(ids);
    check('both shots land on one target', near(hit, 2 * 0.7 * D), `${hit} dealt by one volley (2 x ${r2(0.7 * D)})`);
    const wide = scene(['twin'], [still(at(3), 1000, { radius: 2.4 })], { cls: 'hedgehog' });
    const [quill] = fire(A);
    wait(1);
    const [ring] = lossOf(wide);
    check('a Hedgehog volley hurts one target once per barrel', near(ring, 2 * quill.damage), `${ring} dealt by one volley to a target six quills reach (2 x ${quill.damage})`);
  },
  rear() {
    const was = volley([]);
    const ids = scene(['rear'], [still(at(8)), still(at(-8))]);
    const one = fire(A);
    wait(0.6);
    const [front, back] = lossOf(ids);
    const turn = one.length === 2 ? dot([one[0].dx, one[0].dy, one[0].dz], [one[1].dx, one[1].dy, one[1].dz]) : NaN;
    check('shots per volley', one.length === 2 && was.length === 1 && turn < -0.99, `${one.length} with the card, ${was.length} without, headings ${r2((Math.acos(turn) * 180) / Math.PI)} degrees apart`);
    check('damage in front and behind', near(front, D) && near(back, D), `${front} in front, ${back} behind (shot damage ${r2(D)})`);
  },
  drill() {
    const hits = (cards) => {
      const ids = scene(cards, [still(at(7)), still(at(10)), still(at(13)), still(at(16))]);
      fire(A);
      wait(0.9);
      return lossOf(ids).filter((n) => n > 0).length;
    };
    const was = hits([]), one = hits(['drill']), two = hits(copies('drill', 2));
    check('targets one shot passes through and hurts', was === 1 && one === 2 && two === 3, `${was} without, ${one} with 1 copy, ${two} with 2 copies`);
  },
  scholar() {
    const gained = (cards) => {
      scene(cards, [still(at(8), 10, { xp: 100 })]);
      const mark = A.log.length;
      fire(A);
      wait(0.6);
      return A.since(mark, 'xp').reduce((sum, m) => sum + m.n, 0);
    };
    ratio('points from one critter', gained(['scholar']), gained([]), 1.2, 0.001);
  },
  pound() {
    const hop = stompLoss(['pound']), slam = stompLoss(['pound'], [[200, 4]]), plain = stompLoss([], [[200, 4]]);
    check('slam shortens the fall', slam.airtime < hop.airtime - 0.08 && near(plain.airtime, hop.airtime, 0.05), `${r2(slam.airtime)} s in the air with a slam at 0.2 s, ${r2(hop.airtime)} s without, ${r2(plain.airtime)} s slamming without the card`);
    check('stomp damage at the landing', near(slam.loss, 45, 0.04) && slam.stomps === 1 && plain.loss === 0 && plain.stomps === 0, `${slam.loss} to a critter 0.1 away after a slam, ${hop.loss} after a plain jump, ${plain.loss} without the card (text says 45)`);
  },
  ember() {
    const burnt = (cards) => {
      const ids = scene(cards, [still(at(8))]);
      fire(A);
      wait(0.5);
      const [first] = lossOf(ids), lit = critters.get(ids[0]).burn !== null;
      wait(3.3);
      return { first, extra: lossOf(ids)[0] - first, lit };
    };
    const was = burnt([]), one = burnt(['ember']), two = burnt(copies('ember', 2));
    check('burn damage after the hit, 1 copy', near(one.extra, 0.15 * D) && was.extra === 0 && one.lit, `${r2(one.extra)} over 3.3 s after a ${one.first} hit, ${pct(one.extra / one.first)} (text says 15%), ${was.extra} without`);
    check('burn damage after the hit, 2 copies', near(two.extra, 0.25 * D), `${r2(two.extra)}, ${pct(two.extra / two.first)} (text says 15% + 10%)`);
    const lob = shell(['ember']), lobPlain = shell([]);
    check('a Lobber shell burns what it splashes', lob.lit && near(lob.burnt, 0.15 * lob.hit) && lobPlain.burnt === 0, `${lob.burnt} burn after a ${lob.hit} splash, ${pct(lob.burnt / lob.hit)}; ${lobPlain.burnt} without the card`);
    clear();
    dress(A, ['ember']);
    dress(B, [], { where: at(8) });
    const mark = A.log.length;
    fire(A);
    wait(3.8);
    const hurts = A.since(mark, 'hurt').filter((m) => m.id === B.id), total = 200 - hpOf(B);
    check('a player burns too', hurts.length === 7 && near(total, 1.15 * D), `${hurts.length} damage numbers on the victim, ${r2(total)} in all (${r2(D)} + 15%)`);
  },
  frost() {
    const chilled = (cards) => {
      const [id] = scene(cards, [chaser(at(13))], { level: 3 }), track = [], start = now();
      while (now() - start < 2400) {
        const critter = critters.get(id);
        track.push({ at: now(), far: gap(critter.p, spot), hp: critter.hp, frost: Math.max(0, critter.slows.frost - now()) });
        if (now() - start === 300) fire(A);
        tick();
      }
      const frosted = track.find((sample) => sample.frost > 0), hit = frosted ? frosted.at + frosted.frost - 1000 : track.find((sample) => sample.hp < 1000).at;
      const speed = (from, to) => {
        const span = track.filter((sample) => sample.at >= from && sample.at <= to);
        return (span[0].far - span.at(-1).far) / ((span.at(-1).at - span[0].at) / 1000);
      };
      return { free: speed(track[0].at + 100, hit), slow: speed(hit, hit + 950), thawed: speed(hit + 1050, hit + 1450), left: Math.max(...track.map((sample) => sample.frost)) };
    };
    const was = chilled([]), one = chilled(['frost']);
    check('a critter walks slower after a hit', near(one.slow / one.free, 0.7) && near(was.slow / was.free, 1) && near(one.thawed / one.free, 1) && one.left === 1000, `${r2(one.slow)} units per s for ${r2(one.left / 1000)} s after the hit, ${r2(one.free)} before and ${r2(one.thawed)} once it wears off, x${r2(one.slow / one.free)} (text says 30% slower for 1 s); x${r2(was.slow / was.free)} without the card`);
    const lasts = (cards) => {
      clear();
      dress(A, cards);
      dress(B, [], { where: at(8) });
      const mark = B.log.length;
      fire(A);
      while (!B.since(mark, 'hurt').length) tick();
      const hurtAt = now(), [slow] = B.since(mark, 'slow');
      while (!B.flags().chilled) tick();
      while (B.flags().chilled) tick();
      return { ms: slow?.ms, seen: (now() - hurtAt) / 1000 };
    };
    const p1 = lasts(['frost']), p2 = lasts(copies('frost', 2));
    check('a player is told and shown the chill', p1.ms === 1000 && near(p1.seen, 1, 0.1) && p2.ms === 1500 && near(p2.seen, 1.5, 0.1), `1 copy: slow message of ${p1.ms} ms, chilled flag for ${r2(p1.seen)} s (text says 1 s); 2 copies: ${p2.ms} ms, ${r2(p2.seen)} s (1 + 0.5)`);
    const lob = shell(['frost']), lobPlain = shell([]);
    check('a Lobber shell chills what it splashes', lob.frost > 800 && lobPlain.frost === 0, `chilled for ${r2(lob.frost / 1000)} s more when first seen hurt, ${lobPlain.frost} without the card`);
    clear();
    dress(A, copies('frost', 2));
    dress(B, [], { where: at(9) });
    const track = run(B, 5, { line: true, events: [[2.4, () => fire(A)]] }), cold = track.find((sample) => sample.frost > 0), hit = cold.at + cold.frost - 1500;
    const free = speedIn(track, track[0].at + 500, hit), held = speedIn(track, hit + 100, hit + 1400);
    check('the server holds a chilled player to the slower run', near(held / free, 0.7, 0.04), `${r2(held)} units per s accepted while chilled, ${r2(free)} before, x${r2(held / free)}`);
  },
  bumper() {
    const shoved = (cards) => {
      const [id] = scene(cards, [loose(at(8))]);
      const before = critters.get(id).p;
      fire(A);
      wait(0.6);
      return gap(before, critters.get(id).p);
    };
    const was = shoved([]), one = shoved(['bumper']), two = shoved(copies('bumper', 2));
    check('a critter is shoved back', near(one, 2.5) && near(two, 4.5) && was === 0, `${r2(one)} units with 1 copy, ${r2(two)} with 2 (text says 2.5, then 2.5 + 2), ${was} without`);
    const lob = shell(['bumper']), lobPlain = shell([]);
    check('a Lobber shell shoves what it splashes', near(lob.moved, 2.5) && lobPlain.moved === 0, `${lob.moved} units with the card, ${lobPlain.moved} without`);
    clear();
    dress(A, ['bumper']);
    dress(B, [], { where: at(8) });
    const mark = B.log.length;
    fire(A);
    wait(0.6);
    const [push] = B.since(mark, 'push');
    check('a player is shoved back', push?.n === 2.5 && dot(push.d, fwd) > 0.98, `push message of ${push?.n} units, pointing ${push ? r1((Math.acos(dot(push.d, fwd)) * 180) / Math.PI) : '?'} degrees off the line of fire, which is the curve of the planet over 8 units`);
  },
  charge() {
    const [was] = volley([]);
    scene(['charge']);
    const [tap] = fire(A);
    wait(0.9);
    const early = fire(A, { charge: 1 });
    wait(0.8);
    const [full] = fire(A, { charge: 1 });
    check('a tap fires a plain shot', tap.damage === was.damage && tap.r === was.r && tap.sp === was.sp, `damage ${tap.damage}, radius ${tap.r}, speed ${tap.sp}`);
    check('a full charge needs its second', early === null, `full charge 0.9 s after a shot: ${early ? 'accepted' : 'refused'} (cooldown ${r2(1 / BASE.fireRate)} s + 1 s charge)`);
    ratio('damage of a full charge', full.damage, was.damage, 2);
    ratio('speed of a full charge', full.sp, was.sp, 2);
    ratio('size of a full charge', full.r, was.r, 1 + ABILITY.charge.size);
    check('a charged shot is drawn as a power shot', full.flags === 1 && tap.flags === 0, `flags ${full.flags} charged, ${tap.flags} tapped`);
    scene([], [], { where: at(9) });
    const plain = pace(A);
    scene(['charge'], [], { where: at(9) });
    const fast = pace(A);
    check('the server allows the faster run', near(fast / plain, 1.2, 0.03), `${r2(fast)} units per s accepted, ${r2(plain)} without the card, x${r2(fast / plain)} (text says 20% faster when fully charged; the server allows it at any charge, the client decides when)`);
  },
  splitter() {
    const fan = [0, -0.5, 0.5].map((turn) => still(at(8 - 0.75 - BASE.shotRadius + 5 * Math.cos(turn), 5 * Math.sin(turn))));
    const burst = (cards) => {
      const ids = scene(cards, [still(at(8)), ...fan]);
      const mark = A.log.length;
      const [shot] = fire(A);
      wait(0.9);
      return { loss: lossOf(ids), shot, kids: A.since(mark, 'sh').filter((m) => m.from !== undefined) };
    };
    const was = burst([]), one = burst(['splitter']);
    const made = one.kids.flatMap((m) => m.s.map(shotRow));
    check('one shot bursts into 3 on its first hit', one.kids.length === 1 && made.length === 3 && was.kids.length === 0 && one.kids[0].from === one.shot.id, `${made.length} new shots from ${one.kids.length} burst, each ${r2(made[0]?.damage)} damage (${pct(made[0]?.damage / D)} of the shot), ${was.kids.length} without the card`);
    check('the 3 pieces hit what is behind', one.loss.slice(1).every((n) => near(n, 0.3 * D)) && near(one.loss[0], D) && was.loss.slice(1).every((n) => n === 0), `first target ${one.loss[0]}, the three behind it ${one.loss.slice(1).join(', ')}; without the card ${was.loss.join(', ')}`);
      const lobber = deriveStats('lobber', []), ring = [0, 2, 4].map((k) => still(at(8 + 5 * Math.cos((k * Math.PI) / 3), 5 * Math.sin((k * Math.PI) / 3))));
    const lobbed = (cards) => {
      const ids = scene(cards, [loose(at(8)), ...ring], { cls: 'lobber' });
      const mark = A.log.length;
      fire(A, { e: Math.acos(8 / lobber.range) });
      wait(2.5);
      return { loss: lossOf(ids).slice(1), kids: A.since(mark, 'sh').filter((m) => m.from !== undefined).flatMap((m) => m.s.map(shotRow)) };
    };
    const shell = lobbed(['splitter']), shellPlain = lobbed([]);
    check('a Lobber shell throws 3 pieces where it lands', shell.kids.length === 3 && shell.loss.every((n) => near(n, 0.3 * lobber.damage)) && shellPlain.kids.length === 0 && shellPlain.loss.every((n) => n === 0), `${shell.kids.length} new shots, the three critters 5 away around the landing lost ${shell.loss.join(', ')} (30% of ${r2(lobber.damage)}); without the card ${shellPlain.loss.join(', ')}`);
    const embers = (cards) => {
      scene(cards, [still(at(8)), ...fan], { cls: 'keeper' });
      const mark = A.log.length;
      wait(5);
      return A.since(mark, 'sh').filter((m) => m.from !== undefined).map((m) => m.s.map(shotRow));
    };
    const fiery = embers(['splitter']), fieryPlain = embers([]);
    check('a firefly fireball bursts into 3 small fireballs', fiery.length > 0 && fiery.every((kids) => kids.length === 3 && kids.every((kid) => kid.kind === SHOT_KIND.ember && near(kid.damage, 0.3 * ABILITY.drone.damage))) && fieryPlain.length === 0, `${fiery.length} fireballs burst, each into ${fiery[0]?.length} of ${r2(fiery[0]?.[0].damage)} damage (30% of ${ABILITY.drone.damage}); without the card ${fieryPlain.length}`);
  },
  blast() {
    const pop = (cards) => {
      const ids = scene(cards, [still(at(8)), still(at(8, 2.4)), still(at(7.2, -3.6)), still(at(8, 5))]);
      const mark = A.log.length;
      fire(A);
      wait(0.6);
      return { loss: lossOf(ids), pops: A.since(mark, 'popcorn') };
    };
    const was = pop([]), one = pop(['blast']);
    const edge = (across, ahead = 8) => r2(Math.hypot(ahead - (8 - 0.75 - BASE.shotRadius), across) - 0.75);
    check('the burst hurts what is within 2.5 of the impact', near(one.loss[0], D) && near(one.loss[1], 0.4 * D) && one.loss[2] === 0 && one.loss[3] === 0 && one.pops.length === 1 && one.pops[0].r === 2.5 && was.pops.length === 0, `target ${one.loss[0]}; ${one.loss[1]} to a critter whose edge is ${edge(2.4)} from the impact, ${one.loss[2]} at ${edge(-3.6, 7.2)}, ${one.loss[3]} at ${edge(5)}; burst is ${pct(one.loss[1] / D)} of the shot (the text gives no number); without the card ${was.loss.join(', ')}`);
  },
  lucky() {
    const share = (cards, seconds = 14) => {
      scene([...cards, 'twin', 'rear'], [], { cls: 'hedgehog' });
      const mark = A.log.length;
      for (const end = now() + seconds * 1000; now() < end; wait(0.1)) A.say({ t: 'fire', d: fwd, e: 0, c: 0, h: 0, n: ++fireSeq });
      const shots = A.since(mark, 'sh').filter((m) => m.s[0][1] === A.id).flatMap((m) => m.s.map(shotRow)), low = Math.min(...shots.map((s) => s.damage));
      const doubled = shots.filter((s) => near(s.damage, 2 * low, 0.001));
      return { n: shots.length, doubled: doubled.length, flagged: doubled.every((s) => s.flags === 1) && shots.filter((s) => s.flags === 1).length === doubled.length, odd: shots.filter((s) => !near(s.damage, low, 0.001) && !near(s.damage, 2 * low, 0.001)).length };
    };
    const was = share([], 3), one = share(['lucky']), two = share(copies('lucky', 2));
    const sd = (n, p) => 3.5 * Math.sqrt((p * (1 - p)) / n);
    check('share of shots that deal double damage, 1 copy', Math.abs(one.doubled / one.n - 0.2) < sd(one.n, 0.2) && one.flagged && one.odd === 0 && was.doubled === 0, `${one.doubled} of ${one.n} shots, ${pct(one.doubled / one.n)} (text says 20%), all flagged as power shots: ${one.flagged}; ${was.doubled} of ${was.n} without the card`);
    check('share of shots that deal double damage, 2 copies', Math.abs(two.doubled / two.n - 0.35) < sd(two.n, 0.35), `${two.doubled} of ${two.n} shots, ${pct(two.doubled / two.n)} (text says 20% + 15%)`);
  },
  execute() {
    const dealt = (cards, hp) => {
      const ids = scene(cards, [still(at(8), hp)]);
      fire(A);
      wait(0.6);
      return lossOf(ids, hp)[0];
    };
    const low = dealt(['execute'], 340), high = dealt(['execute'], 360), was = dealt([], 340);
    check('damage to a critter of 1000 health', near(low, 1.5 * D) && near(high, D) && near(was, D), `${low} at 340 health, ${high} at 360 (text says +50% under 35%), ${was} at 340 without the card`);
    const toPlayer = (cards, hp) => {
      clear();
      dress(A, cards);
      dress(B, [], { where: at(8), hp });
      const mark = A.log.length;
      fire(A);
      wait(0.6);
      return A.since(mark, 'hurt').find((m) => m.id === B.id)?.n;
    };
    const weak = toPlayer(['execute'], 69), hale = toPlayer(['execute'], 71);
    check('damage to a player of 200 health', weak === Math.round(1.5 * D) && hale === Math.round(D), `${weak} at 69 health, ${hale} at 71`);
  },
  glass() {
    const [was] = volley([]), [one] = volley(['glass']);
    ratio('shot damage dealt', one.damage, was.damage, 1 + ABILITY.glass.damage);
    const taken = (cards) => {
      clear();
      dress(A, []);
      dress(B, cards, { where: at(8) });
      fire(A);
      wait(0.6);
      return 200 - hpOf(B);
    };
    ratio('damage taken from one shot', taken(['glass']), taken([]), 1 + ABILITY.glass.taken);
  },
  chain() {
    const range = ABILITY.chain.range, far = Math.min(4.4, range - 1);
    const spark = (cards, options = {}) => {
      const ids = scene(cards, [still(at(8)), still(at(8, far)), still(at(8, 2 * far)), still(at(8, -range - 2.5))], options);
      const mark = A.log.length;
      fire(A);
      wait(0.9);
      return { loss: lossOf(ids), zaps: A.since(mark, 'zap') };
    };
    const was = spark([]), one = spark(['chain']), two = spark(copies('chain', 2));
    check('a hit sparks to one more critter', near(one.loss[1], 0.4 * D) && one.loss[2] === 0 && one.loss[3] === 0 && one.zaps.length === 1 && one.zaps[0].p.length === 2 && was.zaps.length === 0 && was.loss[1] === 0, `${one.loss[1]} to a critter ${far} from the target, ${pct(one.loss[1] / one.loss[0])} of the ${one.loss[0]} hit (text says 40%), ${one.loss[2]} to the next one along, ${one.loss[3]} to one ${range + 2.5} away; ${one.zaps.length} bolt drawn, ${was.zaps.length} without the card`);
    check('a second copy sparks on to a third', near(two.loss[1], 0.4 * D) && near(two.loss[2], 0.4 * D) && two.zaps[0]?.p.length === 3, `${two.loss.slice(0, 3).join(', ')} down the line, bolt of ${two.zaps[0]?.p.length} points`);
    const drilled = spark(['chain', 'drill']), longshot = spark(['chain'], { cls: 'longshot' });
    check('a shot that passes through its target still sparks', drilled.zaps.length === 1 && longshot.zaps.length === 1, `${drilled.zaps.length} bolt with Drill Tip, ${longshot.zaps.length} as a Longshot, each hitting one critter and flying on`);
    clear();
    dress(A, ['chain']);
    dress(B, [], { where: at(8, far) });
    const made = spawn([still(at(8))]), mark = A.log.length;
    fire(A);
    wait(0.7);
    const hurt = A.since(mark, 'hurt').find((m) => m.id === B.id);
    check('it sparks to a player', hurt?.n === Math.round(0.4 * D) && lossOf(made)[0] === r2(D), `${hurt?.n} to a player ${far} from the target (40% of ${r2(D)})`);
    dress(B, [], { where: BENCH });

    for (const cls of ['lobber', 'bertha']) {
      const stats = deriveStats(cls, []), e = stats.lob ? Math.acos(8 / stats.range) : 0, across = stats.lob ? stats.splash + 0.75 + 1 : far;
      const lobbed = (cards) => {
        const ids = scene(cards, [still(at(8)), still(at(8, across))], { cls });
        const mark2 = A.log.length;
        fire(A, { e });
        wait(1.5);
        return { loss: lossOf(ids), zaps: A.since(mark2, 'zap').length };
      };
      const got = lobbed(['chain']), plain = lobbed([]);
      check(`a ${CLASSES[cls].name} sparks too`, got.zaps === 1 && near(got.loss[1], 0.4 * got.loss[0]) && plain.loss[1] === 0, `first critter lost ${got.loss[0]}, the second, ${r2(across)} to the side, lost ${got.loss[1]} with the card and ${plain.loss[1]} without, ${got.zaps} bolts`);
    }

    const lane = sparkLane(range);
    const shootNode = (list) => {
      clear();
      dress(A, ['chain'], { where: lane.from });
      const ids = spawn(list), hpA = lane.a.hp, hpB = lane.b.hp, m0 = A.log.length;
      wait(0.15);
      fire(A, { aim: lane.aim });
      wait(0.7);
      return { first: hpA - lane.a.hp, second: hpB - lane.b.hp, zaps: A.since(m0, 'zap').length, loss: lossOf(ids) };
    };
    const shot = shootNode([]);
    check('a hit on a tree or rock sparks to the next one', near(shot.first, D) && near(shot.second, 0.4 * D) && shot.zaps === 1, `shot a ${lane.a.type}: it lost ${r2(shot.first)}, the ${lane.b.type} ${lane.gap} away lost ${r2(shot.second)} (40% of ${r2(D)}), ${shot.zaps} bolt`);
    const both = shootNode([still(norm(lane.a.p.map((v, i) => v + (lane.side[i] * (lane.a.def.radius + 2.2)) / R)))]);
    check('with a critter and a tree both in reach, the spark takes the critter', near(both.loss[0], 0.4 * D) && both.second === 0, `${both.loss[0]} to the critter, ${r2(both.second)} to the ${lane.b.type}`);
  },
  stand() {
    const respawnB = () => {
      wait(3.7);
      B.say({ t: 'respawn' });
      wait(0.3);
    };
    clear();
    dress(A, copies('quick', 5));
    dress(B, ['stand', ...copies('wind', 4)], { where: at(8), hp: 10 });
    const mark = A.log.length, guard = ABILITY.lastStand.protect * 1000;
    fire(A);
    wait(0.35);
    const saved = { hp: B.pl.hp, dead: B.pl.dead, safe: Math.max(0, B.pl.protectedUntil - now()) }, stands = A.since(mark, 'stand').filter((m) => m.id === B.id).length;
    check('a killing blow leaves 1 health', saved.hp === 1 && !saved.dead && stands === 1 && B.me.stand === 0, `health ${saved.hp} after a ${r2(D)} hit at 10 health, ${stands} Last Stand announced, protected for another ${r2(saved.safe / 1000)} s, charge shown as ${B.me.stand === 0 ? 'spent' : 'ready'}`);
    wait(0.05);
    const again = fire(A).length;
    wait(0.3);
    check(`protected for ${ABILITY.lastStand.protect} s`, again === 1 && B.pl.hp === 1 && !B.pl.dead && saved.safe > guard - 300 && saved.safe <= guard, `a second hit 0.4 s after the first dealt ${1 - B.pl.hp}`);
    for (let i = 0; i < 240 && B.me.stand !== 1; i++) wait(0.05);
    check('healing recharges it', B.me.stand === 1 && B.pl.hp > 1, `charge shown as ${B.me.stand === 1 ? 'ready' : 'spent'} once health regrew to ${r1(B.pl.hp)}`);
    Object.assign(B.pl, { hp: 10, lastHurt: now(), hpDirty: true });
    wait(0.1);
    fire(A);
    wait(0.35);
    check('it saves again once recharged', B.pl.hp === 1 && !B.pl.dead, `health ${B.pl.hp}`);
    wait(1.1);
    fire(A);
    wait(0.4);
    check('a spent charge does not save', B.pl.dead, B.pl.dead ? 'the next hit after the protection knocked the player out' : 'still alive');
    respawnB();
    dress(B, [], { where: at(8), hp: 10 });
    fire(A);
    wait(0.4);
    const plain = B.pl.dead;
    check('without the card the blow kills', plain, plain ? 'knocked out' : 'alive');
    respawnB();
    dress(B, ['stand'], { where: at(8), hp: 10 });
    fire(A);
    wait(0.35);
    const spent = B.me.stand === 0, bathed = now();
    Object.assign(B.pl, { p: lm.springs, was: lm.springs });
    while (B.me.stand !== 1 && now() - bathed < 3000) tick();
    check('the springs recharge it too', spent && B.me.stand === 1, `charge spent by the save, shown as ready ${r2((now() - bathed) / 1000)} s after stepping into the springs, long before healing would start (${BASE.regenDelay} s)`);
  },
  momentum() {
    scene([], [], { where: at(9) });
    const was = pace(A);
    scene(['momentum'], [], { where: at(9) });
    const track = run(A, 8), t0 = track[0].at;
    const full = track.find((sample) => sample.flow >= 1), shown = track.find((sample) => sample.surging);
    ratio('fastest run the server allows once it has built', speedIn(track, t0 + 2600, Infinity), was, 1.3);
    check('it builds over 2 s and shows', near((full.at - t0) / 1000, 2, 0.05) && shown !== undefined, `full after ${r2((full.at - t0) / 1000)} s of running, surging flag on other screens ${shown ? `from ${r2((shown.at - t0) / 1000)} s` : 'never'}`);
    dress(A, ['momentum'], { where: at(9) });
    dress(B, [], { where: at(-4) });
    const hit = run(A, 5.5, { line: true, events: [[3.2, () => fire(B)]] }), top = hit.findIndex((sample) => sample.flow >= 1), reset = hit.find((sample, i) => i > top && sample.flow < 1);
    const when = reset.at - reset.flow * ABILITY.momentum.build * 1000, slowed = speedIn(hit, when + 100, when + 700);
    check('getting hit resets it', reset.flow < 0.15 && near(slowed / was, 1 + ABILITY.momentum.run * 0.2, 0.03), `flow fell from 1 to ${r2(reset.flow)} at the hit, and over the next 0.6 s the server allowed ${r2(slowed)} units per s (${r2(was)} without the card, x${r2(slowed / was)}, the build starting over)`);
    dress(B, [], { where: BENCH });
  },
  glide() {
    scene([]);
    const was = flight(A, [], 8);
    scene(['glide']);
    const one = flight(A, [], 8);
    wait(1);
    const free = flight(A);
    check('holding jump while falling drifts down', near(one.sink, ABILITY.glide.fall, 0.05) && one.glided && !was.glided && one.airtime > was.airtime + 0.4, `sinks at ${r2(one.sink)} units per s for ${r2(one.airtime)} s in the air; without the card ${r2(was.sink)} units per s and ${r2(was.airtime)} s; with the card but not holding ${r2(free.airtime)} s`);
  },
  adrenaline() {
    scene(['adrenaline'], [], { where: at(9) });
    const calm = pace(A);
    scene(['adrenaline'], [], { where: at(9), hp: 59 });
    const low = pace(A);
    scene(['adrenaline'], [], { where: at(9), hp: 61 });
    const above = pace(A);
    scene([], [], { where: at(9), hp: 59 });
    const plain = pace(A);
    check('fastest run the server allows under 30% health', near(low / calm, ABILITY.adrenaline.run, 0.03) && near(above / calm, 1, 0.03) && near(plain / calm, 1, 0.03), `${r2(low)} units per s at 59 of 200 health, ${r2(calm)} at full, x${r2(low / calm)} (text says ${pct(ABILITY.adrenaline.run - 1)} faster); ${r2(above)} at 61 health; ${r2(plain)} at 59 health without the card`);
  },
};

// A place to stand and shoot one node whose nearest neighbour is inside spark range, with nothing else in the line of fire.
function sparkLane(range) {
  const plain = nodes.filter((n) => n.hp > 0 && !n.def.blast && awayFromPlaces(n.p));
  for (const a of plain) {
    for (const b of plain) {
      if (a === b || gap(a.p, b.p) > range + 3) continue;
      const away = tangent(a.p, a.p.map((v, i) => v - b.p[i])), across = cross(a.p, away);
      for (const turn of [0, 0.7, -0.7, 1.4, -1.4]) {
        const out = norm(away.map((v, i) => v * Math.cos(turn) + across[i] * Math.sin(turn))), from = advance(a.p, out, 7 / R), aim = tangent(from, a.p.map((v, i) => v - from[i]));
        const impact = advance(a.p, out, (a.def.radius + BASE.shotRadius) / R), reach = gap(impact, b.p) - b.def.radius;
        const others = plain.filter((n) => n !== a && n !== b), lane = Array.from({ length: 8 }, (_, k) => advance(a.p, out, k / R));
        if (reach > range - 0.5 || heightAt(from) < 0.4 || lane.some((q) => gap(q, b.p) < b.def.radius + 1.5) || others.some((n) => gap(impact, n.p) - n.def.radius < reach + 0.5 || lane.some((q) => gap(q, n.p) < n.def.radius + 1.5))) continue;
        return { a, b, from, aim, side: cross(a.p, out), gap: r2(reach) };
      }
    }
  }
  throw new Error('this world has no pair of nodes to spark between');
}

// For each kind of gun, the cards that change nothing about one volley.

const SHOT_CARDS = ['heavy', 'quick', 'sling', 'reach', 'big', 'twin', 'rear', 'drill', 'ember', 'frost', 'bumper', 'charge', 'splitter', 'blast', 'execute', 'glass', 'chain'];

function probe(cls, cards) {
  tick((1000 - (now() % 1000)) / TICK_MS - 1);
  const stats = deriveStats(cls, []), e = stats.lob ? Math.acos(9 / stats.range) : 0, front = 9 - 0.8 - stats.shotRadius;
  const fan = [-0.5, 0.5].map((turn) => still(at(front + 5 * Math.cos(turn), 5 * Math.sin(turn))));
  const ids = scene(cards, [loose(at(9), 300), still(at(11.6)), still(at(14.2)), still(at(16.8)), still(at(9, 2.3)), still(at(9, -4.6)), still(at(-9)), ...fan], { cls, drones: false });
  const mark = A.log.length, before = critters.get(ids[0]).p;
  wait(0.25);
  const shots = fire(A, { e, charge: 1 });
  wait(1);
  const mid = ids.map((id) => critters.get(id));
  // The heaviest volleys knock the first critter out, and it is gone from then on.
  const chilled = mid.map((c) => (c && c.slows.frost > now() ? 1 : 0)).join(''), lit = mid.map((c) => (c?.burn ? 1 : 0)).join(''), moved = mid[0] ? r1(gap(before, mid[0].p)) : 'out';
  wait(0.7);
  const kids = A.since(mark, 'sh').filter((m) => m.from !== undefined).flatMap((m) => m.s.map(shotRow));
  return JSON.stringify({
    rate: r2(A.me.stats.fireRate),
    shots: shots?.map((s) => [r2(s.damage), stats.lob ? 0 : s.r, s.sp, s.rg, s.flags]),
    kids: kids.map((s) => r2(s.damage)),
    zaps: A.since(mark, 'zap').length, pops: A.since(mark, 'popcorn').length,
    moved, chilled, lit,
    loss: ids.map((id, i) => r1((i ? 1000 : 300) - (critters.get(id)?.hp ?? 0))),
  });
}

function matrix(classes) {
  console.log(`\nCards that change nothing about one volley, by class (${SHOT_CARDS.length} shot cards, lucky left out because it is a dice roll):`);
  let dead = 0;
  for (const cls of classes) {
    const plain = probe(cls, []), bans = CLASSES[cls].bans ?? [], idle = SHOT_CARDS.filter((id) => probe(cls, [id]) === plain);
    const offered = idle.filter((id) => !bans.includes(id)), working = bans.filter((id) => SHOT_CARDS.includes(id) && !idle.includes(id));
    dead += offered.length;
    console.log(`${cls.padEnd(10)} offered and dead: ${offered.join(', ') || 'none'}; banned: ${bans.join(', ') || 'none'}${working.length ? `; banned but working: ${working.join(', ')}` : ''}`);
  }
  return dead;
}

// Bots play the full world holding Chain Spark, and every first hit is checked for a second target in spark range.

function survey(seconds) {
  arena.world = true;
  populateCritters();
  for (let i = 0; i < SURVEY_BOTS; i++) addBot(now());
  const RANGES = [5, 6, 7, 8, 9, 10, 12], sparkable = new Set([SHOT_KIND.normal, SHOT_KIND.boulder]), seen = new Map(), hit = new Set(), tally = {};
  const count = (kind) => (tally[kind] ??= { hits: 0, foe: RANGES.map(() => 0), any: RANGES.map(() => 0) });
  let zaps = [], firstHits = 0, sparked = 0, plainHits = 0;
  listen((m) => {
    if (m.t === 'sh') for (const row of m.s) seen.set(row[0], shotRow(row));
    if (m.t === 'zap') zaps.push(m);
    if (m.t !== 'sx' && m.t !== 'sp') return;
    const shot = seen.get(m.id);
    if (m.t === 'sx') seen.delete(m.id);
    if (!shot || hit.has(shot.id) || (m.t === 'sx' && m.hit !== 1) || !sparkable.has(shot.kind) || !players.has(shot.owner)) return;
    hit.add(shot.id);
    const p = norm(shotPosition([shot.x, shot.y, shot.z], [shot.dx, shot.dy, shot.dz], m.dist, [0, 0, 0]));
    firstHits++;
    if (zaps.some((zap) => zap.by === shot.owner && gap(zap.p[0], p) < 1.5)) sparked++;
    if (shot.kind !== SHOT_KIND.normal) return;
    plainHits++;
    const things = [
      ...nodes.filter((n) => n.hp > 0 || gap(p, n.p) < n.def.radius + shot.r + 0.6).map((n) => ({ kind: 'node', p: n.p, radius: n.def.radius })),
      ...[...critters.values()].filter((c) => c.owner !== shot.owner).map((c) => ({ kind: 'critter', p: c.p, radius: c.def.radius })),
      ...[...players.values()].filter((pl) => pl.id !== shot.owner && !pl.dead && pl.y <= AIR_DODGE && !untouchable(pl, now()) && !shielded(pl, now())).map((pl) => ({ kind: 'player', p: pl.p, radius: pl.radius })),
    ].map((thing) => ({ ...thing, gap: gap(p, thing.p) - thing.radius })).sort((a, b) => a.gap - b.gap);
    const struck = things[0];
    if (!struck || struck.gap > shot.r + 0.8) return;
    const row = count(struck.kind), rest = things.slice(1);
    row.hits++;
    RANGES.forEach((range, i) => {
      if (rest.some((thing) => thing.kind !== 'node' && thing.gap < range)) row.foe[i]++;
      if (rest.some((thing) => thing.gap < range)) row.any[i]++;
    });
  });
  for (const end = now() + seconds * 1000; now() < end;) {
    for (const pl of players.values()) {
      if (pl.cards.includes('chain')) continue;
      pl.cards.push('chain');
      refreshStats(pl);
    }
    zaps = [];
    tick();
  }
  console.log(`\n${seconds} simulated s of ${SURVEY_BOTS} bots on the full world, every bot holding chain: ${plainHits} first hits by plain shots`);
  console.log('share of first hits with a second target inside the spark range, by what the shot hit:');
  console.log(`${'hit'.padEnd(9)}${'hits'.padStart(6)}  ${'targets'.padEnd(13)}${RANGES.map((range) => String(range).padStart(6)).join('')}`);
  const total = { hits: 0, foe: RANGES.map(() => 0), any: RANGES.map(() => 0) };
  for (const [kind, row] of [...Object.entries(tally), ['all', total]]) {
    if (kind !== 'all') {
      total.hits += row.hits;
      RANGES.forEach((_, i) => { total.foe[i] += row.foe[i]; total.any[i] += row.any[i]; });
    }
    console.log(`${kind.padEnd(9)}${String(row.hits).padStart(6)}  ${'foes only'.padEnd(13)}${row.foe.map((n) => pct(n / row.hits).padStart(6)).join('')}`);
    console.log(`${''.padEnd(9)}${''.padStart(6)}  ${'foes or nodes'.padEnd(13)}${row.any.map((n) => pct(n / row.hits).padStart(6)).join('')}`);
  }
  console.log(`first hits by plain shots and boulders that sparked: ${sparked} of ${firstHits}, ${pct(sparked / firstHits)}`);
}

export function runCards() {
  const range = flagValue('survey');
  if (range !== undefined) return survey(Number(range) || 420);
  ({ p: spot, fwd, side } = findArena());
  at = (ahead, across = 0) => norm(spot.map((v, i) => v + (fwd[i] * ahead + side[i] * across) / R));
  where = (p) => [(R * dot(p, fwd)) / dot(p, spot), (R * dot(p, side)) / dot(p, spot)];
  BENCH = at(-6, 70);
  A = new Seat('Tester');
  B = new Seat('Target');
  for (const pl of [...players.values()]) if (pl.bot) removePlayer(pl);
  console.log(`base shot damage ${r2(D)}, base run ${r2(RUN)} units per s`);
  dress(B, [], { where: BENCH });
  const only = flagValue('only')?.split(',');
  for (const { id } of CARDS) {
    if (only && !only.includes(id)) continue;
    card = id;
    if (!TESTS[id]) {
      check('no check written', false, cardText(id, 0));
      continue;
    }
    dress(B, [], { where: BENCH });
    TESTS[id]();
  }
  const classes = flagValue('classes');
  const dead = classes === undefined ? 0 : matrix(classes === 'all' || classes === '' ? CLASS_KEYS : classes.split(','));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length ? `, failed: ${[...new Set(failed.map((r) => r.card))].join(', ')}` : ''}${dead ? `, ${dead} dead card and class pairs` : ''}`);
  process.exitCode = failed.length || dead ? 1 : 0;
}
