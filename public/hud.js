import { html, render, nothing } from 'lit-html';
import { classMap } from 'lit-html/directives/class-map.js';
import { keyed } from 'lit-html/directives/keyed.js';
import { unsafeSVG } from 'lit-html/directives/unsafe-svg.js';
import { LEVEL_CAP, RARITY_NAMES, REIGN } from '../shared/world.js';
import { CARD_ICONS } from './icons.js';

const NAME_KEY = 'moonlet.name';
const SPRING = 'cubic-bezier(.34, 1.56, .64, 1)';
const BANNER_ICON = {
  gold: 'star', moon: 'moonface', bounty: 'crown', eclipse: 'eclipse', ship: 'ship',
  hill: 'crown', rush: 'star', reign: 'crown', ascend: 'moonface',
};

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const percent = (value, max) => `${Math.max(0, Math.min(100, (value / max) * 100))}%`;
const noFocus = (e) => e.preventDefault();

function el(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function selfRemoving(node, parent) {
  node.addEventListener('animationend', (e) => {
    if (e.target === node) node.remove();
  });
  parent.append(node);
}

function pop(node, scale = 1.3) {
  node.animate(
    [
      { transform: 'scale(1)' },
      { transform: `scale(${scale}) rotate(-4deg)`, offset: 0.3 },
      { transform: 'scale(1)' },
    ],
    { duration: 380, easing: SPRING, composite: 'add' },
  );
}

function shake(node) {
  node.animate(
    [0, -7, 7, -5, 5, -2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
    { duration: 320, easing: 'ease-out', composite: 'add' },
  );
}

const pressed = (fn) => (e) => {
  pop(e.currentTarget, 1.1);
  fn();
};

const start = $('start');
const nameInput = $('name');
const statusText = $('status');
const charge = $('charge');
const boss = $('boss');
const events = $('events');
const board = $('board');
const reign = $('reign');
const feed = $('feed');
const build = $('build');
const tag = $('tag');
const vitals = $('vitals');
const ability = $('ability');
const toasts = $('toasts');
const evolve = $('evolve');
const offer = $('offer');
const coach = $('coach');
const goal = $('goal');
const prompt = $('prompt');
const promptKey = $('prompt-key');
const promptText = $('prompt-text');
const bars = $('bars');
const death = $('death');
const bannerRoot = $('banner');
const knockouts = $('knockouts');
const floaters = $('floaters');
const hurt = $('hurt');
const stand = $('stand-flash');

const pointers = {};
for (const kind of ['crown', 'boss', 'swarm', 'ship']) {
  const node = $(`pointer-${kind}`);
  pointers[kind] = { node, icon: node.firstElementChild };
}

const listeners = { play() {}, tour() {}, leaveTour() {}, pick() {}, evolve() {}, respawn() {}, home() {} };
const health = { hp: 0, maxHp: 1, regen: null, waitMax: 0, left: '1', seconds: 0, slowed: false, burning: false, stand: undefined };
const level = { n: Infinity, into: 0, need: 1, cls: '' };
const score = { mine: 0, top: 0 };
let owned = new Map();
let lastRank = Infinity;
let lastBossHp = 0;
let reignStage = 0;
let abilityReady = false;
let promptShown = '';
let coachShown = '';
let goalShown = '';
let dead = false;
let deathTimer = 0;
let banners = 0;

const choosers = {
  evolve: { node: evolve, lock: 700, want: '', key: '', liveAt: 0, timer: 0 },
  cards: { node: offer, lock: 400, want: '', key: '', liveAt: 0, timer: 0 },
};

function openChooser(chooser, key) {
  if (key === chooser.key) return;
  chooser.key = key;
  clearTimeout(chooser.timer);
  chooser.node.classList.toggle('is-open', key !== '');
  chooser.node.classList.toggle('is-locked', key !== '');
  if (key === '') return;
  chooser.liveAt = performance.now() + chooser.lock;
  chooser.timer = setTimeout(() => {
    chooser.node.classList.remove('is-locked');
    for (const btn of chooser.node.querySelectorAll('button')) pop(btn, 1.08);
  }, chooser.lock);
}

function refreshChoosers() {
  const { evolve: evo, cards } = choosers;
  openChooser(evo, dead ? '' : evo.want);
  openChooser(cards, dead || evo.want ? '' : cards.want);
  document.body.classList.toggle('is-evolving', evo.key !== '');
  if (evo.key || cards.key) {
    while (toasts.children.length > 1) toasts.firstChild.remove();
  }
}

const chooserReady = (chooser) => chooser.key !== '' && performance.now() >= chooser.liveAt;

nameInput.value = localStorage.getItem(NAME_KEY);

$('play-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  if (!name) {
    shake(nameInput);
    nameInput.focus();
    return;
  }
  localStorage.setItem(NAME_KEY, name);
  listeners.play(name);
});

$('tour').addEventListener('click', () => listeners.tour());
$('tour-leave').addEventListener('click', () => listeners.leaveTour());

function respawn() {
  pop(death.querySelector('.respawn'), 1.08);
  listeners.respawn();
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && death.classList.contains('is-open')) return listeners.home();
  if (!death.classList.contains('is-ready') || e.repeat) return;
  if (e.code !== 'Enter' && e.code !== 'NumpadEnter' && e.code !== 'Space') return;
  e.preventDefault();
  respawn();
});

const markView = (id, cls) => html`<i class="mark mark--${cls}"><svg viewBox="0 0 24 24" aria-hidden="true">${unsafeSVG(CARD_ICONS[id])}</svg></i>`;

function drawHealth() {
  const { hp, maxHp, regen } = health;
  const frac = hp / maxHp;
  vitals.classList.toggle('is-hurt', hp < maxHp);
  vitals.classList.toggle('is-low', frac <= 0.3);
  vitals.classList.toggle('is-mid', frac > 0.3 && frac <= 0.6);
  vitals.classList.toggle('is-healing', regen === 'heal');
  const width = percent(hp, maxHp);
  render(html`
    <span class="vitals__marks">
      ${health.stand === undefined ? nothing : markView('stand', health.stand === 0 ? 'spent' : 'stand')}
      ${health.burning ? markView('ember', 'fire') : nothing}
      ${health.slowed ? markView('frost', 'frost') : nothing}
    </span>
    <div class="hp">
      <i class="hp__ghost" style="width: ${width}"></i>
      <i class="hp__fill" style="width: ${width}"></i>
    </div>
    <span class="vitals__regen">${regen === 'wait' ? html`<i class="regen__ring" style="--left: ${health.left}"></i><b>${Math.ceil(health.seconds)}</b>` : regen === 'heal' ? html`<b class="regen__plus">+</b>` : nothing}</span>`, vitals);
}

function drawBars() {
  const capped = level.n >= LEVEL_CAP;
  render(html`
    <div class="bar bar--score">
      <i class="bar__fill" style="width: ${percent(score.mine, Math.max(1, score.top))}"></i>
      <span class="bar__text">Score: ${fmt(score.mine)}</span>
    </div>
    <div class="bar bar--level">
      <i class="bar__fill" style="width: ${capped ? '100%' : percent(level.into, level.need)}"></i>
      <span class="bar__text">Lvl ${level.n} ${level.cls}</span>
      <div class="bars__fx"></div>
    </div>`, bars);
}

function levelBurst() {
  const fx = bars.querySelector('.bars__fx');
  pop(bars.querySelector('.bar--level'), 1.12);
  bars.querySelector('.bar--level .bar__fill').animate([{ filter: 'brightness(2.4)' }, { filter: 'brightness(1)' }], { duration: 520 });

  const ring = el('i', 'bars__ring');
  fx.append(ring);
  ring.animate(
    [{ transform: 'scale(.3)', opacity: 1 }, { opacity: 1, offset: 0.55 }, { transform: 'scale(3)', opacity: 0 }],
    { duration: 640, easing: 'cubic-bezier(.2, .7, .3, 1)' },
  ).onfinish = () => ring.remove();

  for (let i = 0; i < 14; i++) {
    const spark = el('i', 'bars__spark');
    const angle = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const reach = 64 + Math.random() * 56;
    fx.append(spark);
    spark.animate(
      [
        { transform: 'translate(0, 0) scale(1.3) rotate(0deg)', opacity: 1 },
        { opacity: 1, offset: 0.7 },
        { transform: `translate(${Math.cos(angle) * reach}px, ${Math.sin(angle) * reach}px) scale(.5) rotate(300deg)`, opacity: 0 },
      ],
      { duration: 620 + Math.random() * 280, easing: 'cubic-bezier(.15, .8, .3, 1)' },
    ).onfinish = () => spark.remove();
  }
}

const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}m` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : fmt(n));

const rowView = (row, i, myId, top) => html`<li class=${classMap({ row: true, 'is-me': row.id === myId })} style="--hue: ${row.hue}">
  <i class="row__fill" style="width: ${percent(row.score, Math.max(1, top))}"></i>
  <span class="row__text">
    ${i === 0 ? html`<i class="crown"></i>` : nothing}
    <span class="row__name">${row.name}</span>
    ${row.stars > 0 ? html`<i class="row__stars" style="--n: ${row.stars}"></i>` : nothing}
    <b class="row__score">${short(row.score)}</b>
  </span>
</li>`;

const pickView = (card, i) => html`<button class="pick r${card.rarity}" type="button" style="--i: ${i}" @mousedown=${noFocus} @click=${pressed(() => listeners.pick(i))}>
  <span class="pick__bg"></span>
  <kbd class="pick__key">${i + 1}</kbd>
  <span class="pick__rarity">${RARITY_NAMES[card.rarity]}</span>
  <span class="pick__icon"><svg viewBox="0 0 24 24" aria-hidden="true">${unsafeSVG(CARD_ICONS[card.id])}</svg></span>
  <span class="pick__name">${card.name}</span>
  <span class="pick__desc">${card.desc}</span>
  ${owned.has(card.id) ? html`<span class="pick__have">have ${owned.get(card.id)}</span>` : nothing}
  ${card.rarity === 2 ? html`<i class="star pick__star"></i><i class="star pick__star"></i>` : nothing}
</button>`;

const classView = (option, i) => html`<button class="class" type="button" style="--i: ${i}" @mousedown=${noFocus} @click=${pressed(() => listeners.evolve(option.id))}>
  <kbd class="class__key">${i + 1}</kbd>
  <span class="class__name">${option.name}</span>
  <span class="class__desc">${option.desc}</span>
</button>`;

const capView = (key) => (key === 'mouse' || key === 'click'
  ? html`<i class=${key === 'click' ? 'mouse mouse--left' : 'mouse'}></i>`
  : html`<kbd class=${key.length > 1 ? 'wide' : ''}>${key}</kbd>`);

const perkView = (card) => html`<span class="perk r${card.rarity}"><i></i>${card.name}${card.count > 1 ? html`<b>×${card.count}</b>` : nothing}</span>`;

const deathView = (info, left) => html`
  <div class="death__card panel">
    <div class="death__stars"><i class="star"></i><i class="star"></i><i class="star"></i></div>
    <h2 class="death__title">Knocked out!</h2>
    <p class="death__by">by <b>${info.byName}</b></p>
    ${info.killer ? html`<div class="death__build">
      <p class="death__class">Level ${info.killer.level} ${info.killer.cls}</p>
      <div class="death__cards">${info.killer.cards.map(perkView)}</div>
    </div>` : nothing}
    <dl class="death__stats">
      <div><dt>Score</dt><dd>${fmt(info.score)}</dd></div>
      <div><dt>Level</dt><dd>${info.level} ${info.cls}</dd></div>
      <div><dt>Time alive</dt><dd>${clock(info.alive)}</dd></div>
      <div><dt>Knockouts</dt><dd>${info.kills}</dd></div>
    </dl>
    <div class="death__timer">
      <span>Back on your feet in</span>
      <b class="death__count">${left}</b>
    </div>
    <button class="respawn" type="button" tabindex="-1" @mousedown=${noFocus} @click=${respawn}>Jump back in<kbd>Enter</kbd></button>
    <p class="death__note">You come back at <b>level <span>${info.back}</span></b></p>
    <p class="death__tip"><b>Tip</b>${info.tip}</p>
    <button id="death-home" class="death__home" type="button" tabindex="-1" @mousedown=${noFocus} @click=${() => listeners.home()}>Home<kbd>Esc</kbd></button>
  </div>`;

export const hud = {
  onPlay(cb) { listeners.play = cb; },
  onTour(cb) { listeners.tour = cb; },
  onLeaveTour(cb) { listeners.leaveTour = cb; },
  onPick(cb) { listeners.pick = cb; },
  onEvolve(cb) { listeners.evolve = cb; },
  onRespawn(cb) { listeners.respawn = cb; },

  onHome(cb) { listeners.home = cb; },

  showStart() {
    start.classList.add('is-open');
    nameInput.focus();
    nameInput.select();
  },

  hideStart() {
    start.classList.remove('is-open');
    if (start.contains(document.activeElement)) document.activeElement.blur();
  },

  setStatus(text) {
    statusText.textContent = text;
  },

  setPlaying(playing) {
    document.body.classList.toggle('is-playing', playing);
  },

  setRookie(rookie) {
    document.body.classList.toggle('is-rookie', rookie);
  },

  setTouring(touring) {
    document.body.classList.toggle('is-touring', touring);
  },

  setHealth(hp, maxHp) {
    const hit = hp < health.hp;
    Object.assign(health, { hp, maxHp });
    drawHealth();
    if (hit) shake(vitals.querySelector('.hp'));
  },

  setRegen(state, seconds) {
    if (state !== health.regen) health.waitMax = 0;
    health.regen = state;
    if (state === 'wait') {
      health.waitMax = Math.max(health.waitMax, seconds);
      health.left = health.waitMax > 0 ? (seconds / health.waitMax).toFixed(3) : '0';
      health.seconds = seconds;
    }
    drawHealth();
  },

  setStand(state) {
    if (state === health.stand) return;
    health.stand = state;
    drawHealth();
  },

  flashStand() {
    stand.animate(
      [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 0 }],
      { duration: 900, easing: 'ease-out' },
    );
  },

  setSlowed(on) {
    if (on === health.slowed) return;
    health.slowed = on;
    drawHealth();
  },

  setBurning(on) {
    if (on === health.burning) return;
    health.burning = on;
    drawHealth();
  },

  setLevel(n, into, need, cls) {
    const leveled = n > level.n;
    Object.assign(level, { n, into, need, cls });
    drawBars();
    if (leveled) levelBurst();
  },

  setScore(mine, top) {
    if (mine === score.mine && top === score.top) return;
    Object.assign(score, { mine, top });
    drawBars();
  },

  setLeaderboard(rows, myId) {
    const top = rows.slice(0, 10);
    render(top.map((row, i) => rowView(row, i, myId, top[0].score)), board);
    const rank = top.findIndex((row) => row.id === myId);
    if (rank !== -1 && rank < lastRank) pop(board.children[rank], 1.12);
    lastRank = rank === -1 ? Infinity : rank;
  },

  showCards(cards, left) {
    const want = cards.map((card) => card.id).join();
    choosers.cards.want = want;
    render(html`
      <div class="picks">${keyed(want, cards.map(pickView))}</div>
      ${left > 1 ? html`<b class="picks__left">${left} picks left</b>` : nothing}`, offer);
    refreshChoosers();
  },

  hideCards() {
    choosers.cards.want = '';
    refreshChoosers();
  },

  cardsReady() {
    return chooserReady(choosers.cards);
  },

  showEvolve(options) {
    const want = options.map((option) => option.id).join();
    choosers.evolve.want = want;
    render(html`
      <h2 class="evolve__title" aria-label="Evolve">
        <i class="star"></i><span>E</span><span>v</span><span>o</span><span>l</span><span>v</span><span>e</span><i class="star"></i>
      </h2>
      <p class="choose">Pick your class. Press <kbd>1</kbd> to <kbd>${options.length}</kbd></p>
      <div class="classes" style="--n: ${options.length}">${keyed(want, options.map(classView))}</div>`, evolve);
    refreshChoosers();
  },

  hideEvolve() {
    choosers.evolve.want = '';
    refreshChoosers();
  },

  evolveReady() {
    return chooserReady(choosers.evolve);
  },

  setPrompt(key, text) {
    const next = `${key}\n${text}`;
    if (next === promptShown) return;
    promptShown = next;
    promptKey.textContent = key;
    promptText.textContent = text;
    prompt.classList.add('is-open');
    prompt.animate(
      [{ transform: 'translateY(22px) scale(.5)', opacity: 0 }, { transform: 'translateY(0) scale(1)', opacity: 1 }],
      { duration: 420, easing: SPRING },
    );
  },

  clearPrompt() {
    promptShown = '';
    prompt.classList.remove('is-open');
  },

  setCoach(view) {
    const next = view ? `${view.id}\n${view.cheer}\n${view.groups.map((group) => group.text)}` : '';
    if (next === coachShown) return;
    const entering = !view || !coachShown.startsWith(`${view.id}\n`);
    coachShown = next;
    coach.classList.toggle('is-open', view !== null);
    if (!view) return;
    coach.classList.toggle('is-cheer', view.cheer);
    render(view.groups.map((group, i) => html`<span class="coach__group">
      ${view.cheer && i === 0 ? html`<i class="coach__check"></i>` : group.keys.length ? html`<span class="coach__caps">${group.keys.map(capView)}</span>` : nothing}
      <b>${group.text}</b>
    </span>`), coach);
    if (view.cheer) pop(coach, 1.12);
    else if (entering) {
      coach.animate(
        [{ transform: 'translateY(22px) scale(.5)', opacity: 0 }, { transform: 'translateY(0) scale(1)', opacity: 1 }],
        { duration: 420, easing: SPRING },
      );
    }
  },

  setGoal(info) {
    const next = info ? `${info.icon}\n${info.text}` : '';
    if (next === goalShown) return;
    goalShown = next;
    goal.classList.toggle('is-open', info !== null);
    if (info) render(html`<i class=${info.icon}></i><span>${info.text}</span>`, goal);
    if (info?.pop) pop(goal, 1.25);
  },

  setAbility(label, ready) {
    ability.classList.toggle('is-on', label !== null);
    const isReady = label !== null && ready >= 1;
    if (label !== null) {
      render(html`
        <div class=${classMap({ ability__dial: true, 'is-ready': isReady })} style="--ready: ${ready}"><kbd>Shift</kbd></div>
        <span class="ability__label">${label}</span>`, ability);
    }
    if (isReady && !abilityReady) pop(ability.querySelector('.ability__dial'), 1.35);
    abilityReady = isReady;
  },

  setEvents(list) {
    render(list.map((item) => {
      const left = Math.max(0, Math.ceil(item.seconds));
      return html`<p class=${classMap({ event: true, 'is-ending': left <= 5 })}><span>${item.label}</span><b>${clock(left)}</b></p>`;
    }), events);
  },

  setEvent(label, secondsLeft) {
    hud.setEvents([{ label, seconds: secondsLeft }]);
  },

  clearEvent() {
    hud.setEvents([]);
  },

  setReign(info) {
    reign.classList.toggle('is-open', info !== null);
    if (info === null) return;
    reign.classList.toggle('is-mine', info.mine);
    const atTop = info.stage >= 4;
    const resting = info.moonIn > 0 && info.into >= info.step;
    render(html`
      <div class="reign__row">
        <span class="reign__lead"><i class="crown"></i><b class="reign__mult">x${info.multiplier}</b></span>
        <b class="reign__name">${info.mine ? 'Your reign' : info.name}</b>
        <span class="reign__stars">${[0, 1, 2, 3].map((i) => html`<i class=${classMap({ star: true, 'is-on': i < info.stage })}></i>`)}</span>
      </div>
      <div class="reign__track">
        <div class="reign__fill" style="width: ${atTop ? '100%' : percent(info.into, info.step)}"></div>
        <span class="reign__text">${atTop ? (info.mine ? 'Ascend!' : 'Max') : resting ? `Moon in ${clock(info.moonIn)}` : `${fmt(info.into)} / ${fmt(info.step)}`}</span>
      </div>
      <p class="reign__hint">Hold the crown for ${REIGN.stages} stars to become the Moon</p>`, reign);
    if (info.stage > reignStage) pop(reign.querySelectorAll('.reign__stars .star')[info.stage - 1], 1.7);
    reignStage = info.stage;
  },

  setCharge(frac) {
    charge.classList.toggle('is-on', frac !== null);
    if (frac === null) return;
    charge.classList.toggle('is-full', frac >= 1);
    charge.style.setProperty('--charge', frac);
  },

  knockout(text, points) {
    while (knockouts.children.length > 2) knockouts.firstChild.remove();
    const node = el('div', points === undefined ? 'knockout knockout--other' : 'knockout');
    node.append(el('span', 'knockout__text', text));
    if (points !== undefined) node.append(el('b', 'knockout__points', points));
    selfRemoving(node, knockouts);
  },

  setTag(text) {
    tag.textContent = text;
  },

  setBuild(cards) {
    render(cards.map(perkView), build);
    cards.forEach((card, i) => {
      if (!(owned.get(card.id) >= card.count)) pop(build.children[i], 1.25);
    });
    owned = new Map(cards.map((card) => [card.id, card.count]));
  },

  showDeath(info) {
    clearInterval(deathTimer);
    const endsAt = performance.now() + info.seconds * 1000;
    let shown = -1;
    const tick = () => {
      const left = Math.max(0, Math.ceil((endsAt - performance.now()) / 1000));
      if (left === shown) return;
      shown = left;
      render(deathView(info, left), death);
      pop(death.querySelector('.death__count'), 1.4);
      if (left > 0) return;
      clearInterval(deathTimer);
      death.classList.add('is-ready');
    };
    death.classList.remove('is-ready');
    deathTimer = setInterval(tick, 100);
    tick();
    death.classList.add('is-open');
    dead = true;
    refreshChoosers();
  },

  hideDeath() {
    clearInterval(deathTimer);
    death.classList.remove('is-open', 'is-ready');
    dead = false;
    refreshChoosers();
  },

  toast(text) {
    for (const old of [...toasts.children]) {
      if (old.textContent === text) old.remove();
    }
    const room = choosers.evolve.key || choosers.cards.key ? 0 : 2;
    while (toasts.children.length > room) toasts.firstChild.remove();
    selfRemoving(el('div', 'toast', text), toasts);
  },

  floater(text, x, y, kind) {
    const node = el('div', `floater k-${kind}`, text);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.style.setProperty('--drift', `${Math.round(Math.random() * 36 - 18)}px`);
    selfRemoving(node, floaters);
  },

  flashHurt() {
    hurt.animate(
      [{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 0 }],
      { duration: 520, easing: 'ease-out' },
    );
  },

  banner(title, subtitle, kind) {
    let i = 0;
    const word = (w) => html`<span class="banner__word">${[...w].map((ch) => html`<span style="--i: ${i++}">${ch}</span>`)}</span> `;
    const end = (e) => {
      if (e.animationName === 'banner-life') render(nothing, bannerRoot);
    };
    render(keyed(++banners, html`<div class="banner__show b-${kind}" @animationend=${end}>
      ${BANNER_ICON[kind] ? html`<i class="${BANNER_ICON[kind]} banner__icon"></i>` : nothing}
      <div class="banner__band"></div>
      <div class="banner__text">
        <h2 class="banner__title">${title.split(' ').map(word)}</h2>
        <p class="banner__sub">${subtitle}</p>
      </div>
    </div>`), bannerRoot);
  },

  killFeed(text) {
    while (feed.children.length > 3) feed.firstChild.remove();
    selfRemoving(el('li', 'feed__line', text), feed);
  },

  setBoss(name, hp, maxHp) {
    const width = percent(hp, maxHp);
    render(html`
      <i class="moonface"></i>
      <b class="boss__name">${name}</b>
      <div class="boss__track">
        <div class="boss__ghost" style="width: ${width}"></div>
        <div class="boss__fill" style="width: ${width}"></div>
        <span class="boss__text">${fmt(Math.max(0, Math.ceil(hp)))} / ${fmt(Math.round(maxHp))}</span>
      </div>`, boss);
    const face = boss.querySelector('.moonface');
    if (hp < lastBossHp && face.getAnimations().length === 0) shake(face);
    lastBossHp = hp;
    boss.classList.add('is-open');
  },

  hideBoss() {
    boss.classList.remove('is-open');
  },

  setPointer(kind, x, y, deg, visible) {
    const { node, icon } = pointers[kind];
    node.style.visibility = visible ? 'visible' : 'hidden';
    node.style.transform = `translate(${x}px, ${y}px) rotate(${deg}deg)`;
    icon.style.transform = `rotate(${-deg}deg)`;
  },
};
