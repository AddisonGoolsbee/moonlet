import * as THREE from 'three';
import {
  sizeOf, CLASSES, classStats, R, PROTECT_MS, CARD_BY_ID, cardText, configureWorld, makeWorld, RESPAWN_MS, DEATH_LEVEL_KEEP, GRAVITY, CRITTERS, CRITTER_KEYS, REIGN, PLAYER_RADIUS, SWIM, EVENTS, LUCKY, ASCEND, ABILITY,
} from '../shared/world.js';
import { PLAYER_ROW, decodeFlags, PLAYER_FLAG } from '../shared/protocol.js';
import { ROOM_CODE } from '../shared/rooms.js';
import { faultFields } from '../shared/diagnostics.js';
import { recovery } from './recovery.js';
import { hud } from './hud.js';
import { coach } from './coach.js';
import { lobby } from './lobby.js';
import { state } from './state.js';
import { roster, avatars, tmpA, ground, timed, nodeViews, params, anyTangent, roomCode, shots, serverNow, critters, screenPoint, tmpB, tangentize, tmpC, scene } from './scene.js';
import { moon } from './sky.js';
import { ocean, buildPlanet, buildNodes, hurtNodes, setLucky, writeNode, setNodeHp } from './planet.js';
import { ringMark, ringFor, laneMark } from './marks.js';
import { addZone, places, eruptGeyser } from './places.js';
import { levelUp, burst, surgeBurst, ringEffect, xpMotes, KNOCKOUT_MOTE_XP, BOLT_KINKS, boltMesh, bolts, flashEffect, effect } from './effects.js';
import { play, sfx } from './sound.js';
import { addShot, volleys, shifts, shotAt, FIX_MS, LATE_FADE, LATE_MAX, passTarget, shotImpact, SLOWED_SHOT } from './shots.js';
import { applyCritters, buildCritters, telegraph, raiseCritter } from './critters.js';
import { applyBoss, applyShip, addMeteor, startBlackhole, startHill, giantMark, potatoBlast, potato, boss, ship, endHill, endBlackhole, lavaGolem, golemBurst } from './events.js';
import { nearness, applyVisitors, tour, eye, startKillcam, stopKillcam } from './camera.js';
import { startQuake } from './quake.js';
import { rank, markAttacker, reign, banner } from './ui.js';
import { capturePointer, touch } from './input.js';
import { dropAvatar, addAvatar } from './players.js';
import { me, resetMotion, takeOff, setZip } from './motion.js';

const CRITTER_COLOR = { blob: '#35c7b0', hopper: '#ff8ad1', spitter: '#6fc04f', golem: '#8d939c', sentinel: '#bff6ff', golden: '#ffd23f', shard: '#fff3a6', turret: '#7ad155', lavagolem: '#ff7a2e' };
const life = { at: 0, kills: 0, score: 0 };
let topScore = 0;
let podId = 0;

function applyRoster(list) {
  roster.clear();
  for (const info of list) roster.set(info.id, info);
  for (const id of [...avatars.keys()]) if (!roster.has(id)) dropAvatar(id);
  const rows = [...list].sort((a, b) => b.score - a.score);
  for (const info of list) {
    const a = avatars.get(info.id);
    if (!a) continue;
    a.av.setName(`${info.name} · ${info.level}`);
    a.av.setCrown(info.id === state.leaderId);
    a.size = info.size || sizeOf(info.level);
    a.av.setStars(info.stars || 0);
    if (info.level > a.level && !a.dead) levelUp(a);
    a.level = info.level;
    if (info.cls !== a.cls) {
      a.cls = info.cls;
      a.av.setClass(info.cls);
      burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.5), a.p, '#ffffff', 24, 7);
    }
  }
  const alive = rows.filter((r) => !r.dead);
  hud.setLeaderboard(alive.map((r) => ({ id: r.id, name: r.name, score: r.score, hue: r.hue, stars: r.stars || 0 })), me.id);
  topScore = rows.length ? rows[0].score : 0;
  hud.setScore(me.score, topScore);
  const place = alive.findIndex((r) => r.id === me.id), old = roster.get(rank.above);
  if (old && place >= 0 && alive.indexOf(old) > place) rank.passed = { name: old.name, place: place + 1, until: performance.now() + 2600 };
  Object.assign(rank, { place: place + 1, above: place > 0 ? alive[place - 1].id : 0 });
  if (!me.playing) hud.setStatus(state.fullNote || (list.length === 1 ? '1 explorer on the planet' : `${list.length} explorers on the planet`));
}

function healStart(a) {
  const [x, y] = screenPoint(tmpB.copy(a.av.group.position).addScaledVector(a.p, 2.6 * a.size));
  if (tmpB.z < 1) hud.floater('Healing', x, y, 'heal');
}

function applySnapshot(m) {
  state.serverOffset = Math.max(m.now - performance.now(), state.serverOffset - 0.25);
  for (const r of m.p) {
    const id = r[PLAYER_ROW.id];
    let a = avatars.get(id);
    if (!a) {
      const info = roster.get(id);
      if (!info) continue;
      a = addAvatar(info);
    }
    const info = roster.get(id);
    const flags = decodeFlags(PLAYER_FLAG, r[PLAYER_ROW.flags]);
    const hp = r[PLAYER_ROW.hp], dead = flags.dead, prot = flags.protected;
    a.pilot = flags.pilot;
    a.healing = flags.healing;
    const shield = flags.shield ? 1 : 0;
    a.av.setChill(flags.chilled && !dead);
    const surging = flags.surging && !dead;
    a.gliding = flags.gliding && !dead;
    a.burning = flags.burning && !dead;
    a.dashing = flags.dashing && !dead;
    if (surging && !a.surging && id !== me.id) surgeBurst(a);
    a.surging = surging;
    if (shield !== a.shield) {
      a.shield = shield;
      a.av.setShield(shield);
    }
    const stasis = flags.stasis && info ? classStats(info.cls).stasis : 0;
    if (stasis !== a.stasis) {
      a.stasis = stasis;
      a.av.setStasis(stasis);
      if (stasis) play('stasis', nearness(a.p));
    }
    if (id === me.id) me.pilot = a.pilot;
    a.hp = hp;
    if (prot !== a.prot) {
      a.prot = prot;
      if (!prot) a.av.setFaded(false);
      else ringEffect(a.p, R + ground(a.p) + 0.3, 3.2, 0.9, PROTECT_MS / 1000, '#8ff3ff', true);
    }
    a.dead = dead;
    a.av.group.visible = !dead && !a.pilot;
    if (id === me.id) {
      if (hp < me.hp) {
        me.hurtAt = performance.now();
        me.flow = 0;
      }
      me.hp = hp;
      if (a.healing && !me.healing && !dead) healStart(a);
      me.healing = a.healing;
      continue;
    }
    const p = PLAYER_ROW.p, f = PLAYER_ROW.f;
    a.tp.set(r[p], r[p + 1], r[p + 2]).normalize();
    a.tf.set(r[f], r[f + 1], r[f + 2]);
    a.ty = r[PLAYER_ROW.y];
    a.mv = r[PLAYER_ROW.mv];
    if (a.fresh) {
      a.p.copy(a.tp);
      a.f.copy(a.tf);
      a.fresh = false;
    }
  }
  if (m.sea !== undefined && m.sea !== state.sea) {
    state.sea = m.sea;
    ocean.scale.setScalar((R + state.sea) / R);
  }
  applyCritters(m.c);
  applyBoss(m.b);
  applyShip(m.ship);
  applyVisitors(m.v);
  state.snapAt = performance.now();
}

function countCards(ids) {
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  return counts;
}

const perksOf = (counts) => [...counts].map(([id, count]) => ({ id, name: CARD_BY_ID[id].name, rarity: CARD_BY_ID[id].rarity, count }));

function applyMe(m) {
  if (m.evo && !me.evo) play('evolveOffer');
  else if (m.offer && !me.offer) play('cardOffer', 0.7);
  Object.assign(me, { level: m.level, xp: m.xp, hp: m.hp, maxHp: m.maxHp, stats: m.stats, offer: m.offer, evo: m.evo, cls: m.cls, ascend: Boolean(m.ascend), score: m.score });
  life.score = Math.max(life.score, m.score);
  hud.setHealth(m.hp, m.maxHp);
  hud.setStand(m.stand);
  hud.setLevel(m.level, m.xp, m.need, CLASSES[m.cls].name);
  hud.setScore(m.score, topScore);
  hud.setRookie(coach.rookie(m.level));
  const counts = countCards(m.cards);
  hud.setBuild(perksOf(counts));
  if (m.evo) hud.showCards(m.evo.map((id) => ({ id, name: CLASSES[id].name, desc: CLASSES[id].desc, cls: true })), m.picks);
  else if (m.offer) hud.showCards(m.offer.map((id) => ({ id, name: CARD_BY_ID[id].name, desc: cardText(id, counts.get(id) || 0), rarity: CARD_BY_ID[id].rarity })), m.picks);
  else hud.hideCards();
}

const HELD = new Set(['potato', 'giant', 'bounty']);

function setTimed(k, name, until) {
  timed.set(k, { name, until });
}

const handlers = {
  hello(m) {
    state.serverOffset = m.now - performance.now();
    tour.id = m.visitor;
    if (m.room) configureWorld(m.room.settings);
    lobby.setRoom(m.room);
    state.world = makeWorld(m.seed);
    buildPlanet();
    buildNodes();
    buildCritters();
    for (const [id, hp, lucky, ago] of m.nodes) {
      const v = nodeViews[id];
      v.hp = hp;
      v.hurtAt = performance.now() - ago;
      if (hp > 0 && hp < v.type.hp) hurtNodes.add(v);
      if (lucky) setLucky(v, true);
      if (hp <= 0) {
        v.grow = v.growTo = 0;
        writeNode(v);
      }
    }
    applyRoster(m.roster);
    for (const r of m.shots) addShot(r);
    for (const [id, hp] of m.worn) shots.get(id).hp = hp;
    applyCritters(m.critters);
    applyBoss(m.boss);
    for (const z of m.zones) addZone(z);
    m.geysers.forEach((until, i) => { places.geysers[i].until = until; });
    for (const rock of m.rocks) addMeteor(rock);
    for (const f of m.flights) setTimed(f.k, f.name, f.until);
    if (m.ev && !(HELD.has(m.ev.k) && !m.ev.id)) {
      setTimed(m.ev.k, m.ev.name, m.ev.until);
      if (m.ev.k === 'blackhole') startBlackhole(m.ev.p);
      if (m.ev.k === 'hill') startHill(m.ev.p);
      if (m.ev.k === 'giant') giantMark.id = m.ev.id;
      if (m.ev.k === 'lavagolem') Object.assign(lavaGolem, { id: m.ev.id, maxHp: m.ev.hp, wake: 0 });
      if (m.ev.k === 'potato') handlers.potato({ t: 'potato', id: m.ev.id, name: m.ev.name });
    }
    const auto = params.get('name');
    if (auto) send({ t: 'join', name: auto });
  },
  you(m) {
    me.id = m.id;
    me.volley = 0;
    me.p.set(m.p[0], m.p[1], m.p[2]).normalize();
    anyTangent(me.p, me.f);
    me.c.copy(me.f);
    me.playing = true;
    me.dead = false;
    Object.assign(life, { at: performance.now(), kills: 0, score: 0 });
    hud.hideStart();
    hud.setPlaying(true);
    play('joinGame');
    coach.begin();
    capturePointer();
    const info = roster.get(me.id);
    if (info && !avatars.has(me.id)) addAvatar(info);
  },
  full(m) {
    state.fullNote = `${roomCode ? 'This private game' : 'The planet'} is full (${m.max} players). Take a tour while a spot opens.`;
    hud.setStatus(state.fullNote);
  },
  me: applyMe,
  s: applySnapshot,
  roster: (m) => applyRoster(m.r),
  sh(m) {
    const own = m.n !== undefined && m.s[0][1] === me.id, at = own ? volleys.findIndex((v) => v.n === m.n) : -1;
    const volley = volleys[at], ghosts = volley ? volley.ids.map((id) => shots.get(id)) : [], bounced = m.from !== undefined;
    if (own) me.volley = m.v;
    if (volley) state.rtt += (performance.now() - volley.at - state.rtt) * 0.2;
    for (const v of volleys.splice(0, at + 1)) for (const id of v.ids) shots.delete(id);
    const now = serverNow();
    const skipped = (m.skip ?? []).map(([kind, id]) => (kind === 'p' ? avatars.get(id) : kind === 'c' ? critters.get(id) : nodeViews[id])).filter(Boolean);
    m.s.forEach((r, k) => {
      const shift = volley ? volley.t0 - r[11] : bounced ? shifts.get(m.from) || 0 : 0, g = ghosts[k];
      r[11] += shift;
      const s = addShot(r, Boolean(volley));
      for (const target of skipped) s.skip.add(target);
      s.shift = shift;
      if (shift) shifts.set(s.id, shift);
      if (shifts.size > 512) shifts.delete(shifts.keys().next().value);
      const dist = Math.min(s.rg, (s.sp * (now - s.t0)) / 1000);
      if (g) {
        Object.assign(s, { checked: g.checked, stop: g.stop, held: g.held, stopAt: g.stopAt, shown: g.shown, target: g.target, skip: g.skip, passed: g.passed, ct: g.ct, ring: g.ring });
        s.hp -= g.damage - g.hp;
        if (dist > 0) {
          s.fix = shotAt(g, dist, new THREE.Vector3()).sub(shotAt(s, dist, tmpA));
          s.fixAt = performance.now();
          s.fixMs = FIX_MS;
        }
      } else if (bounced && dist > 0) {
        s.lag = dist;
        s.lagAt = performance.now();
      }
    });
  },
  sx(m) {
    const s = shots.get(m.id), by = m.by !== undefined && shots.get(m.by);
    if (by) by.hp = m.left;
    if (!s) return;
    s.end = m.dist;
    s.hit = m.hit;
    if (Math.abs(m.dist - s.held) < 2) state.lateBy = Math.max(state.lateBy * LATE_FADE, Math.min(LATE_MAX, performance.now() - s.stopAt + s.shift));
    if (s.shown && Math.abs(m.dist - s.stop) < 2) shots.delete(s.id);
  },
  sp(m) {
    const s = shots.get(m.id);
    if (!s) return;
    s.passed.push(m.dist);
    if (Math.abs(m.dist - s.stop) < 2) passTarget(s, m.dist);
    else if (s.checked >= m.dist) shotImpact(s, m.dist, false);
  },
  n(m) {
    setNodeHp(nodeViews[m.id], m.hp, m.by, m.l);
  },
  hurt(m) {
    const a = avatars.get(m.id);
    if (a) {
      a.av.flash();
      const chest = tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.1 * a.size);
      burst(chest, a.p, '#ff3b3b', Math.min(18, 5 + Math.round(m.n / 5)), 6, 1.1);
      burst(chest, a.p, '#ffffff', 4, 8, 0.7);
      if (m.by !== me.id && (m.id === me.id || eye.distanceTo(a.p) * R < 40)) {
        const [x, y] = screenPoint(tmpB.copy(a.av.group.position).addScaledVector(a.p, 2.6 * a.size));
        if (tmpB.z < 1) hud.floater(`-${m.n}`, x + (Math.random() - 0.5) * 24, y, 'hurt');
      }
    }
    if (m.id === me.id) {
      hud.flashHurt();
      play('hit');
      me.shake = Math.max(me.shake, 1);
      me.hurtAt = performance.now();
      me.hp = m.hp;
      me.healing = false;
      hud.setHealth(me.hp, me.maxHp);
      if (m.by !== me.id) markAttacker(m.by);
    } else if (m.by === me.id && a) {
      const [x, y] = screenPoint(tmpA.copy(a.av.group.position).addScaledVector(a.p, 2.6 * a.size));
      if (tmpB.z < 1) hud.floater(String(m.n), x + (Math.random() - 0.5) * 24, y, m.c ? 'crit' : 'hit');
      play('hit');
    } else if (a) {
      play('hit', nearness(a.p) * 0.45);
    }
  },
  xp(m) {
    const mine = avatars.get(me.id);
    if (!mine) return;
    const [x, y] = screenPoint(tmpA.copy(mine.av.group.position).addScaledVector(me.p, 3));
    if (m.k === 'kill') {
      life.kills++;
      hud.floater(`+${m.n}`, x, y - 30, 'crit');
      hud.knockout(m.name ? `Knocked out ${m.name}` : 'Knockout', m.n);
      play('levelUp', 0.8);
      return;
    }
    if (m.k === 'assist') {
      hud.floater(`+${m.n} assist`, x + (Math.random() - 0.5) * 40, y - 20, 'xp');
      sfx.xp();
      return;
    }
    hud.floater(`+${m.n}`, x + (Math.random() - 0.5) * 60, y, 'xp');
    if (m.k !== 'node' && m.k !== 'critter') sfx.xp();
  },
  dead(m) {
    const a = avatars.get(m.id), info = roster.get(m.id);
    if (a) {
      burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1), a.p, '#ff3b3b', 10, 5);
      if (m.by > 0 && m.by !== m.id) xpMotes(tmpA, a.p, m.by, KNOCKOUT_MOTE_XP);
      a.dead = true;
      a.dieAt = performance.now();
      a.av.flash();
    }
    if (info) hud.killFeed(m.by === m.id ? `${info.name} was caught by their own shot` : `${m.byName} knocked out ${info.name}`);
    if (info && m.id !== me.id && m.by !== me.id) hud.knockout(m.by === m.id ? `${info.name} knocked themselves out` : `${m.byName} knocked out ${info.name}`);
    if (m.id === me.id) {
      me.dead = true;
      resetMotion();
      play('knockedOut');
      hud.hideCards();
      hud.clearPrompt();
      hud.setTag(null);
      document.exitPointerLock();
      const killer = m.cards && roster.get(m.by);
      hud.showDeath({
        byName: m.byName, seconds: RESPAWN_MS / 1000, tip: coach.tip({ touch: touch.on, auto: me.auto }),
        back: Math.min(me.level, Math.max(1, Math.floor(me.level * DEATH_LEVEL_KEEP) + me.stats.keep)),
        score: life.score, level: me.level, cls: CLASSES[me.cls].name, alive: Math.round((performance.now() - life.at) / 1000), kills: life.kills,
        killer: killer && { cls: CLASSES[killer.cls].name, level: killer.level, cards: perksOf(countCards(m.cards)).sort((x, y) => y.rarity - x.rarity) },
      });
      startKillcam(m.by, m.byName);
    }
  },
  spawn(m) {
    if (m.id === me.id) {
      resetMotion();
      stopKillcam();
      me.p.set(m.p[0], m.p[1], m.p[2]).normalize();
      tangentize(me.f, me.p);
      tangentize(me.c, me.p);
      me.dead = false;
      Object.assign(life, { at: performance.now(), kills: 0, score: me.score });
      takeOff(0, GRAVITY, performance.now(), 7);
      hud.hideDeath();
      play('respawn');
      coach.begin();
      const mine = avatars.get(me.id);
      if (mine) Object.assign(mine, { dieAt: 0, dropping: true });
      capturePointer();
      return;
    }
    const a = avatars.get(m.id);
    if (a) Object.assign(a, { fresh: true, dieAt: 0, dropping: true });
  },
  cx(m) {
    const c = critters.get(m.id);
    if (!c) return;
    if (m.by) {
      burst(tmpA.copy(c.p).multiplyScalar(R + ground(c.p) + 0.8), c.p, m.by < 0 ? '#a26bff' : CRITTER_COLOR[c.key], c.key === 'golem' ? 26 : 12, 6, c.key === 'golem' ? 1.6 : 1);
      if (m.by > 0) xpMotes(tmpA, c.p, m.by, CRITTERS[c.key].xp);
      if (c.key !== 'lavagolem') play(c.key === 'blob' ? 'blobSquish' : 'critterDie', nearness(c.p));
      c.dying = 0.01;
      return;
    }
    critters.delete(m.id);
  },
  raise: raiseCritter,
  met: addMeteor,
  zone: addZone,
  reign(m) {
    if ((m.id || 0) !== state.leaderId) {
      avatars.get(state.leaderId)?.av.setCrown(false);
      state.leaderId = m.id || 0;
      avatars.get(state.leaderId)?.av.setCrown(true);
    }
    if (!m.id) {
      Object.assign(reign, { id: 0, stage: 0, mine: false, resting: false });
      hud.setReign(null);
      return;
    }
    const mine = m.id === me.id, fresh = m.id !== reign.id;
    if (mine && (fresh || m.stage > reign.stage)) {
      banner('Your reign', [`Fill ${REIGN.stages} stars to become the Moon`, 'Hunters are coming for you', 'Meteors are aimed at you', 'Sentinels are dropping on you', 'The moon is awake. Press G to become it.'][m.stage], 'reign');
      if (m.stage > 0) play('bountyStart');
    } else if (!mine && me.playing && (fresh || m.stage > reign.stage)) {
      hud.killFeed(fresh ? `${m.name} took the crown` : `${m.name}'s reign reached stage ${m.stage}`);
    }
    Object.assign(reign, { id: m.id, stage: m.stage, mine, resting: m.moonIn > 0 && m.into >= m.step });
    hud.setReign({ name: m.name, stage: m.stage, into: m.into, step: m.step, moonIn: m.moonIn, mine });
  },
  geyser(m) {
    const g = places.geysers[m.i];
    g.until = m.until;
    if (m.by === me.id) return;
    eruptGeyser(g, performance.now());
    play('geyser', nearness(g.dir));
  },
  pod(m) {
    addMeteor({ id: `pod${podId++}`, p: m.p, at: m.at, pod: 1 });
  },
  warn(m) {
    const c = critters.get(m.id);
    if (!c) return;
    c.warnAt = performance.now();
    c.warnMs = m.ms;
    if (c.key === 'popper') telegraph(c, ringMark(c.p, CRITTERS.popper.fuse.radius + PLAYER_RADIUS, ringFor(c.owner)), 0);
    if (CRITTERS[c.key].slam) telegraph(c, ringMark(m.to ? new THREE.Vector3(m.to[0], m.to[1], m.to[2]).normalize() : c.p, CRITTERS[c.key].slam.radius + PLAYER_RADIUS, ringFor(c.owner)), m.air || 0, Boolean(m.to));
    if (c.key === 'charger') telegraph(c, laneMark(CRITTERS.charger.radius + PLAYER_RADIUS, CRITTERS.charger.charge.speed * CRITTERS.charger.charge.seconds, ringFor(c.owner)), CRITTERS.charger.charge.seconds * 1000);
    play(c.key === 'popper' ? 'popperFuse' : c.key === 'lavagolem' ? 'lavaRoar' : 'stomp', nearness(c.p) * (c.key === 'lavagolem' ? 1 : 0.6));
  },
  zap(m) {
    const pts = m.p.map((p) => tmpB.set(p[0], p[1], p[2]).normalize().clone());
    const line = [];
    for (let i = 0; i < pts.length; i++) {
      const at = (dir) => dir.clone().multiplyScalar(R + ground(dir) + 1);
      line.push(at(pts[i]));
      if (i === pts.length - 1) break;
      const side = tmpA.subVectors(pts[i + 1], pts[i]).cross(pts[i]).normalize().clone();
      for (let j = 1; j < BOLT_KINKS; j++) {
        const dir = pts[i].clone().lerp(pts[i + 1], j / BOLT_KINKS).normalize();
        line.push(at(dir).addScaledVector(side, (j % 2 ? 1 : -1) * (0.5 + Math.random() * 0.6)).addScaledVector(dir, Math.random() * 0.6));
      }
    }
    const bolt = boltMesh(line);
    scene.add(bolt);
    bolts.push({ mesh: bolt, t: 0 });
    for (const dir of pts.slice(1)) {
      flashEffect(tmpA.copy(dir).multiplyScalar(R + ground(dir) + 1), 0.4, 1.8, 0.25, '#fff3a0');
      burst(tmpA, dir, '#fff7b0', 8, 6, 0.7);
    }
    play('zap', nearness(pts[0]) * (m.by === me.id ? 0.5 : 0.3));
  },
  afflict(m) {
    const c = critters.get(m.id);
    if (!c) return;
    if (m.burn) c.burnUntil = performance.now() + ABILITY.burn.seconds * 1000;
    if (m.frost) c.chillUntil = performance.now() + m.frost * 1000;
  },
  stand(m) {
    const a = avatars.get(m.id);
    if (!a) return;
    const at = tmpA.copy(a.av.group.position).addScaledVector(a.p, 1.2 * a.size);
    flashEffect(at, 0.5, 3.2 * a.size, 0.4, '#ffd84a');
    ringEffect(a.p, R + ground(a.p) + 0.3, 0.6, 5, 0.6, '#ffd84a', false);
    ringEffect(a.p, R + ground(a.p) + 0.25, 0.4, 3.4, 0.8, '#ffffff', false);
    burst(at, a.p, '#ffd84a', 26, 8, 1.2);
    burst(at, a.p, '#ffffff', 10, 6, 0.8);
    a.av.cheer();
    play('respawn', nearness(a.p), 1.2);
    const [x, y] = screenPoint(tmpB.copy(a.av.group.position).addScaledVector(a.p, 3 * a.size));
    if (tmpB.z < 1) hud.floater('Last Stand!', x, y, 'stand');
    if (m.id === me.id) {
      me.shake = Math.max(me.shake, 1.2);
      hud.flashStand();
    }
  },
  leap(m) {
    const c = critters.get(m.id);
    if (!c) return;
    c.leapAt = performance.now();
    c.leapMs = m.ms;
    c.warnMs = 0;
  },
  slam(m) {
    tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    if (m.k === CRITTER_KEYS.indexOf('lavagolem')) {
      ringEffect(tmpB, R + ground(tmpB) + 0.4, 1, m.r, 0.45, '#ff7a2e', false);
      ringEffect(tmpB, R + ground(tmpB) + 0.35, 0.8, m.r * 0.8, 0.7, '#ffc04a', false);
      ringEffect(tmpB, R + ground(tmpB) + 0.3, 0.5, m.r * 1.15, 0.9, '#3a2f31', false);
      burst(tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.3), tmpB, '#3a2f31', 50, 11, 2.2);
      burst(tmpA, tmpB, '#ff8a24', 45, 15, 1.6);
      burst(tmpA, tmpB, '#ffe58a', 20, 9, 1.2);
      effect('flash', 2, m.r * 0.75, 0.35, '#ff7a2e', false).position.copy(tmpA);
      const v = nearness(tmpB);
      play('lavaStomp', v);
      me.shake = Math.max(me.shake, v * 4);
      return;
    }
    ringEffect(tmpB, R + ground(tmpB) + 0.35, 0.8, m.r, 0.45, '#ffb0a0', false);
    ringEffect(tmpB, R + ground(tmpB) + 0.3, 0.4, m.r * 0.75, 0.6, '#d9c9a0', false);
    burst(tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.3), tmpB, '#8d939c', 22, 8, 1.5);
    const v = nearness(tmpB);
    play('stomp', v);
    me.shake = Math.max(me.shake, v * 2.4);
  },
  pop(m) {
    const dir = tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    if (m.big) {
      potatoBlast(dir.clone(), m.r);
      return;
    }
    const at = tmpA.copy(dir).multiplyScalar(R + ground(dir) + 0.6);
    burst(at, dir, '#ff6a2b', 26, 9, 1.3);
    burst(at, dir, '#ffd34a', 14, 6, 1);
    burst(at, dir, '#3b3446', 10, 5, 1.1);
    play('pop', nearness(dir));
  },
  slow(m) {
    me.slows[m.k] = performance.now() + m.ms;
  },
  sw(m) {
    const s = shots.get(m.id);
    if (!s) return;
    const travelled = (s.sp * (m.at - s.t0 + s.shift)) / 1000, now = serverNow(), was = shotAt(s, Math.min(s.rg, (s.sp * (now - s.t0)) / 1000), new THREE.Vector3());
    s.slowed = m.sp < s.sp || (s.slowed && m.sp === s.sp);
    s.sp = m.sp;
    s.t0 = m.at - (travelled / m.sp) * 1000 + s.shift;
    if (s.shift) {
      s.fix = was.sub(shotAt(s, Math.min(s.rg, (s.sp * (now - s.t0)) / 1000), tmpA));
      s.fixAt = performance.now();
      s.fixMs = Math.max(FIX_MS, ((s.fix.length() * R) / s.sp) * 1000);
    }
    s.color.copy(s.tint);
    if (s.slowed) s.color.lerp(SLOWED_SHOT, 0.6);
  },
  zip(m) {
    const a = avatars.get(m.id);
    if (!a || m.id === me.id) return;
    setZip(m.id, new THREE.Vector3(m.to[0], m.to[1], m.to[2]), performance.now(), m.ms);
    play('grapple', nearness(a.p));
  },
  push(m) {
    me.push = { d: new THREE.Vector3(m.d[0], m.d[1], m.d[2]), left: m.n };
  },
  boom(m) {
    tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.8);
    burst(tmpA, tmpB, '#ff7a2e', 44, 12, 2);
    burst(tmpA, tmpB, '#ffe066', 24, 8, 1.4);
    burst(tmpA, tmpB, '#57505c', 14, 6, 1.8);
    ringEffect(tmpB, R + ground(tmpB) + 0.35, 0.8, m.r, 0.4, '#ff7a2e', false);
    const v = nearness(tmpB);
    play('boomPod', v);
    me.shake = Math.max(me.shake, v * 2.6);
  },
  stomp(m) {
    tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    ringEffect(tmpB, R + ground(tmpB) + 0.35, 0.6, m.r, 0.4, '#fff2a8', false);
    ringEffect(tmpB, R + ground(tmpB) + 0.3, 0.3, m.r * 0.7, 0.55, '#ffffff', false);
    burst(tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.3), tmpB, '#d9c9a0', 18, 7);
    const v = nearness(tmpB);
    play('stompCrash', v);
    me.shake = Math.max(me.shake, v * 1.6);
  },
  thud(m) {
    tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    ringEffect(tmpB, R + ground(tmpB) + 0.35, 1, 9, 0.6, '#ffb0a0', false);
    burst(tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 0.3), tmpB, '#c9b784', 26, 8, 1.6);
    const v = nearness(tmpB);
    play('stomp', v);
    me.shake = Math.max(me.shake, v * 3);
  },
  act(m) {
    me.abilityAt = performance.now() + m.cd * 1000;
  },
  air(m) {
    const now = performance.now();
    Object.assign(me, { pounding: false, landAt: now });
    if (m.dive) {
      Object.assign(me, { diving: true, diveStart: now - (SWIM.diveTime * 1000 - m.dive), diveUntil: now + m.dive, air: null });
      return;
    }
    if (me.diving) Object.assign(me, { diving: false, diveAt: now + SWIM.diveCooldown * 1000 });
    if (m.a) {
      takeOff(m.a[1], m.a[2], now, m.a[0]);
      me.popping = Boolean(m.pop);
    } else Object.assign(me, { air: null, y: 0, vy: 0 });
  },
  pos(m) {
    if (me.warp || me.dead) return;
    me.zip = null;
    me.push = null;
    me.p.set(m.p[0], m.p[1], m.p[2]).normalize();
    tangentize(me.f, me.p);
    tangentize(me.c, me.p);
  },
  potato(m) {
    potato.id = m.id;
    if (timed.has('potato') && m.name) timed.get('potato').name = m.name;
    if (!m.id) return;
    const holder = avatars.get(m.id);
    if (holder) {
      const thrower = m.from && avatars.get(m.from);
      potato.drop = !thrower;
      if (thrower) potato.start.copy(thrower.av.group.position).addScaledVector(thrower.p, 3.2 * thrower.size);
      else potato.start.copy(holder.av.group.position).addScaledVector(holder.p, 18);
      potato.tossAt = performance.now();
      potato.caught = false;
      play('potatoToss', m.id === me.id || m.from === me.id ? 0.9 : nearness(holder.p));
    }
    if (m.id === me.id) banner('You have the hot potato', 'Hit someone to pass it', 'swarm');
    else if (m.from === me.id) hud.toast(`Passed the hot potato to ${m.name}`);
    else if (!m.from) banner(`${m.name} has the hot potato`, 'Stay out of the red ring', 'swarm');
  },
  popcorn(m) {
    const dir = tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
    const at = tmpA.copy(dir).multiplyScalar(R + ground(dir) + 0.8);
    burst(at, dir, '#fff6d5', 12, 6, 0.9);
    burst(at, dir, '#ffd34a', 8, 5, 0.8);
    ringEffect(dir, R + ground(dir) + 0.3, 0.3, m.r, 0.3, '#ffe08a', false);
    play('pop', nearness(dir) * 0.5);
  },
  swap(m) {
    const a = avatars.get(m.id);
    if (a) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1), a.p, '#a26bff', 18, 6);
    if (m.id === me.id && !me.dead) {
      Object.assign(me, { zip: null, warp: 1, warpT: 0, warpTo: new THREE.Vector3(m.p[0], m.p[1], m.p[2]).normalize() });
      play('warpIn');
    } else if (a) {
      a.fresh = true;
      ringEffect(tmpB.set(m.p[0], m.p[1], m.p[2]).normalize(), R + ground(tmpB) + 0.4, 0.4, 3.5, 0.5, '#a26bff', false);
    }
  },
  warp(m) {
    const a = avatars.get(m.id);
    if (a) burst(tmpA.copy(a.av.group.position).addScaledVector(a.p, 1), a.p, '#a26bff', 18, 6);
    if (m.id === me.id) {
      me.warpTo = new THREE.Vector3(m.p[0], m.p[1], m.p[2]).normalize();
    } else if (a) {
      a.fresh = true;
      tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
      ringEffect(tmpB, R + ground(tmpB) + 0.4, 0.4, 3.5, 0.5, '#a26bff', false);
    }
  },
  ev(m) {
    const until = serverNow() + (m.dur || 0) * 1000;
    if (m.k === 'swarm') {
      setTimed('swarm', '', until);
      banner('Swarm', 'Run or fight', 'swarm');
      play('swarmStart');
    } else if (m.k === 'gravity') {
      setTimed('gravity', '', until);
      banner('Low gravity', 'Jumps go much higher', 'gravity');
      play('gravityStart');
    } else if (m.k === 'shuffle') {
      setTimed('shuffle', '', until);
      banner('Shuffle', `Everyone swaps places in ${EVENTS.shuffle.delay} seconds`, 'swarm');
      play('warpIn');
    } else if (m.k === 'fog') {
      setTimed('fog', '', until);
      banner('Thick fog', 'You can barely see', 'eclipse');
      play('eclipseStart');
    } else if (m.k === 'potato' && m.id) {
      setTimed('potato', m.name, until);
      play('bountyStart');
    } else if (m.k === 'blackhole') {
      setTimed('blackhole', '', until);
      startBlackhole(m.p);
      banner('Black hole', 'Run from the pull', 'blackhole');
      play('moonWake');
    } else if (m.k === 'giant' && m.id) {
      setTimed('giant', m.name, until);
      giantMark.id = m.id;
      if (m.id === me.id) banner('You are the giant', `Survive ${EVENTS.giant.duration} seconds`, 'giant');
      else banner(`${m.name} is a giant`, 'Bring them down for a big prize', 'giant');
      play('bountyStart');
    } else if (m.k === 'giantdown') {
      giantMark.id = 0;
      banner('The giant fell', m.topName && m.topName !== m.byName ? `${m.byName} landed the knockout. ${m.topName} hit hardest.` : `${m.byName} brought down ${m.name}`, 'good');
      play('moonDown');
    } else if (m.k === 'giantkept') {
      giantMark.id = 0;
      banner(`${m.name} survived`, 'The giant shrinks back down, a lot richer', 'reign');
    } else if (m.k === 'eclipse') {
      setTimed('eclipse', '', until);
      banner('Eclipse', 'Critters enraged, points doubled', 'eclipse');
      play('eclipseStart');
    } else if (m.k === 'bounty' && m.id) {
      setTimed('bounty', m.name, until);
      if (m.id === me.id) banner('Bounty on you', 'Double reward for knocking you out', 'bounty');
      else banner(`Bounty on ${m.name}`, 'Double reward for knocking them out', 'bounty');
      play('bountyStart');
    } else if (m.k === 'hill') {
      setTimed('hill', '', until);
      startHill(m.p);
      banner('King of the hill', 'Stand in the gold ring for points', 'hill');
      play('goldenChime');
    } else if (m.k === 'flood') {
      setTimed('flood', '', until);
      banner('Flood', 'Get to high ground', 'flood');
      play('swarmStart');
    } else if (m.k === 'rush') {
      setTimed('rush', '', until);
      banner('Gold rush', `Trees and rocks pay ${LUCKY.xp} times as much`, 'rush');
      play('goldenChime');
    } else if (m.k === 'quake') {
      setTimed('quake', '', until);
      banner('Earthquake', 'Jump the cracks', 'quake');
      startQuake();
    } else if (m.k === 'ascend') {
      setTimed('ascend', m.name, until);
      banner(`${m.name} has become the Moon`, 'Team up to shoot it down', 'ascend');
      play('moonWake');
      me.shake = Math.max(me.shake, 3);
    } else if (m.k === 'descend') {
      timed.delete('ascend');
      if (m.survived) banner('The Moon survived', `${m.name} held the sky and earns ${ASCEND.surviveStars} stars`, 'reign');
      else banner('The Moon has fallen', m.byName ? `${m.byName} landed the most damage on ${m.name}` : `${m.name} fell from the sky`, 'good');
      tmpC.copy(moon.group.position).normalize();
      burst(moon.group.position, tmpC, '#ffffff', 60, 14, 2.4);
      burst(moon.group.position, tmpC, '#3fe6ff', 40, 10, 2);
      play('moonDown');
      me.shake = 2.5;
      boss.hiddenUntil = performance.now() + 15000;
      moon.group.position.set(300, 90, 0);
    } else if (m.k === 'ship') {
      banner('A UFO has landed', 'Beat the alien to fly it', 'ship');
      play('shipLand');
    } else if (m.k === 'shipfly') {
      setTimed('ship', m.name, until);
      banner(`${m.name} took the UFO`, 'Keep moving. Stay out from under it', 'ship');
      play('shipBoard');
    } else if (m.k === 'shipray') {
      ship.rayUntil = until;
      ship.rayHot = serverNow() + m.warm * 1000;
      play('deathRay', Math.max(0.3, nearness(ship.dir)));
    } else if (m.k === 'shipcrash') {
      timed.delete('ship');
      tmpB.set(m.p[0], m.p[1], m.p[2]).normalize();
      tmpA.copy(tmpB).multiplyScalar(R + ground(tmpB) + 1);
      burst(tmpA, tmpB, '#ff7a2e', 70, 16, 2.6);
      burst(tmpA, tmpB, '#fff2a8', 40, 11, 2);
      ringEffect(tmpB, R + ground(tmpB) + 0.4, 1, EVENTS.ship.crashRadius, 0.6, '#ff7a2e', false);
      play('shipCrash', Math.max(0.4, nearness(tmpB)));
      me.shake = Math.max(me.shake, nearness(tmpB) * 4);
    } else if (m.k === 'shipgone') {
      hud.toast('The UFO left without a pilot');
    } else if (m.k === 'end') {
      timed.delete(m.what);
      if (m.what === 'hill') endHill();
      if (m.what === 'blackhole') endBlackhole();
      if (m.what === 'giant') giantMark.id = 0;
      if (m.what === 'lavagolem') lavaGolem.id = 0;
    } else if (m.k === 'meteor') {
      banner('Meteor shower', 'Stay out of the red rings', 'meteor');
      play('meteorWarn');
    } else if (m.k === 'gold') {
      banner('A golden critter is loose', 'Knock it out for a big prize', 'gold');
      play('goldenChime');
    } else if (m.k === 'moon') {
      banner('The Moon is waking up', 'Everyone shoot it', 'moon');
      play('moonWake');
    } else if (m.k === 'moondead') {
      banner('The moon is down', `${m.byName} hit it hardest`, 'good');
      tmpC.copy(moon.group.position).normalize();
      burst(moon.group.position, tmpC, '#ffffff', 60, 14, 2.4);
      burst(moon.group.position, tmpC, '#ffd84a', 40, 10, 2);
      play('moonDown');
      me.shake = 2.5;
      boss.hiddenUntil = performance.now() + 15000;
      moon.group.position.set(300, 90, 0);
    } else if (m.k === 'lavagolem') {
      setTimed('lavagolem', '', until);
      Object.assign(lavaGolem, { id: m.id, maxHp: m.hp, wake: m.wake });
      banner('Lava golem', 'Bring it down', 'lava');
      play('lavaRise');
      me.shake = Math.max(me.shake, 2);
    } else if (m.k === 'lavadown') {
      lavaGolem.id = 0;
      banner('Lava golem down', m.byName ? `${m.byName} hit it hardest` : 'It crumbled', 'good');
      play('lavaFall', Math.max(0.5, golemBurst(m.p, true)));
    } else if (m.k === 'lavagone') {
      lavaGolem.id = 0;
      golemBurst(m.p, false);
      hud.toast('The lava golem cooled to stone');
    } else if (m.k === 'moongone') {
      hud.toast('The moon went back to sleep');
    }
  },
};

let ws;
const lastReport = new Map();
export function reportFault(kind, error, ms) {
  const now = performance.now();
  if (now - (lastReport.get(kind) ?? -Infinity) < 15000) return;
  lastReport.set(kind, now);
  if (error) console.error(`Moonlet ${kind}`, error);
  if (ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > 32768) return;
  const match = typeof error?.stack === 'string' && error.stack.match(/\/build\/((?:main|chunk)(?:-[A-Z0-9]{8})?\.js):(\d+):(\d+)/);
  const fault = faultFields({ kind, error: error?.name, ms: Math.round(ms), file: match?.[1], line: Number(match?.[2]), col: Number(match?.[3]) });
  if (fault) ws.send(JSON.stringify({ t: 'client-fault', ...fault }));
}

export function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${roomCode ? `?room=${encodeURIComponent(roomCode)}` : ''}`);
  hud.setStatus('Connecting…');
  const gameError = (error) => {
    if (typeof error?.stack === 'string' && error.stack.includes(`${location.origin}/build/`)) reportFault('runtime-error', error);
  };
  window.addEventListener('error', (e) => gameError(e.error));
  window.addEventListener('unhandledrejection', (e) => gameError(e.reason));
  let visibleAt = performance.now(), stale = false;
  const visibility = () => { visibleAt = performance.now(); };
  document.addEventListener('visibilitychange', visibility);
  const watch = setInterval(() => {
    const gap = performance.now() - Math.max(state.snapAt, visibleAt);
    const waiting = !document.hidden && me.playing && gap > 5000;
    if (waiting === stale) return;
    stale = waiting;
    recovery('connection', waiting ? 'Waiting for world updates.' : null);
    if (waiting) reportFault('snapshot-gap', null, gap);
  }, 1000);
  ws.onmessage = (e) => {
    let m;
    try {
      m = JSON.parse(e.data);
      handlers[m.t](m);
    } catch (error) {
      reportFault('message-error', error);
      if (m?.t === 'hello' || m?.t === 'you') recovery('startup', 'Could not load the game.');
    }
  };
  ws.onclose = () => {
    clearInterval(watch);
    document.removeEventListener('visibilitychange', visibility);
    recovery('connection', null);
    me.playing = false;
    tour.on = false;
    hud.setTouring(false);
    stopKillcam();
    if (document.pointerLockElement) document.exitPointerLock();
    hud.setPlaying(false);
    hud.hideDeath();
    hud.hideCards();
    hud.showStart();
    if (roomCode && !ROOM_CODE.test(roomCode)) return lobby.gone();
    hud.setStatus('Lost the server. Reconnecting…');
    const check = () => fetch(roomCode ? `/api/rooms/${roomCode}` : '/', { cache: 'no-store' }).then((r) => {
      if (r.ok) location.reload();
      else if (roomCode && r.status === 404) {
        clearInterval(poll);
        lobby.gone();
      }
    }, () => {});
    const poll = setInterval(check, 2000);
    if (roomCode) check();
  };
}

export const send = (m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
