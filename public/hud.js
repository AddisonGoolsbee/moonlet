import { LEVEL_CAP, RARITY_NAMES } from '/shared/world.js';
import { CARD_ICONS } from '/icons.js';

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

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function icon(id) {
  const node = el('span', 'pick__icon');
  node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${CARD_ICONS[id]}</svg>`;
  return node;
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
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

const start = $('start');
const nameInput = $('name');
const statusText = $('status');
const vitals = $('vitals');
const heart = $('heart');
const healthFill = $('health-fill');
const healthGhost = $('health-ghost');
const healthText = $('health-text');
const levelBadge = $('level');
const levelText = $('level-n');
const xpFill = $('xp-fill');
const xpText = $('xp-text');
const xpFx = $('xp-fx');
const board = $('board');
const feed = $('feed');
const build = $('build');
const className = $('class-name');
const tag = $('tag');
const regenRing = $('regen-ring');
const regenText = $('regen-text');
const ability = $('ability');
const abilityDial = $('ability-dial');
const abilityLabel = $('ability-label');
const events = $('events');
const charge = $('charge');
const reign = $('reign');
const reignName = $('reign-name');
const reignStars = $('reign-stars');
const reignFill = $('reign-fill');
const reignText = $('reign-text');
const reignMult = $('reign-mult');
const knockouts = $('knockouts');
const classes = $('classes');
const evolveHint = $('evolve-hint');
const offer = $('offer');
const chooseLeft = $('choose-left');
const picks = $('picks');
const boss = $('boss');
const bossFace = $('boss-face');
const bossName = $('boss-name');
const bossFill = $('boss-fill');
const bossGhost = $('boss-ghost');
const bossText = $('boss-text');
const bannerRoot = $('banner');
const death = $('death');
const deathBy = $('death-by');
const deathCount = $('death-count');
const deathLevel = $('death-level');
const respawnButton = $('respawn');
const evolve = $('evolve');
const prompt = $('prompt');
const promptKey = $('prompt-key');
const promptText = $('prompt-text');
const toasts = $('toasts');
const floaters = $('floaters');
const hurt = $('hurt');

const pointers = {};
for (const kind of ['crown', 'boss', 'swarm', 'ship']) {
  const node = $(`pointer-${kind}`);
  pointers[kind] = { node, icon: node.firstElementChild };
}

const listeners = { play() {}, tour() {}, leaveTour() {}, pick() {}, evolve() {}, respawn() {}, home() {} };
const owned = new Map();

let lastHp = 0;
let lastLevel = Infinity;
let lastRank = Infinity;
let lastBossHp = 0;
let boardKey = '';
let reignStage = 0;
let chargeOn = false;
let chargeFull = false;
let offerKey = '';
let buildKey = '';
let evolveKey = '';
let promptShown = '';
let dead = false;
let regenKey = '';
let regenState = null;
let regenTotal = 0;

const choosers = {
  evolve: { node: evolve, lock: 700, liveAt: 0, timer: 0, shown: '' },
  cards: { node: offer, lock: 400, liveAt: 0, timer: 0, shown: '' },
};

function refreshChoosers() {
  const want = { evolve: dead ? '' : evolveKey, cards: dead || evolveKey ? '' : offerKey };
  for (const name of ['evolve', 'cards']) {
    const chooser = choosers[name];
    if (want[name] === chooser.shown) continue;
    chooser.shown = want[name];
    clearTimeout(chooser.timer);
    chooser.node.classList.toggle('is-open', chooser.shown !== '');
    chooser.node.classList.toggle('is-locked', chooser.shown !== '');
    if (chooser.shown === '') continue;
    chooser.liveAt = performance.now() + chooser.lock;
    chooser.timer = setTimeout(() => {
      chooser.node.classList.remove('is-locked');
      for (const card of chooser.node.querySelectorAll('button')) pop(card, 1.08);
    }, chooser.lock);
  }
  document.body.classList.toggle('is-evolving', choosers.evolve.shown !== '');
  if (choosers.evolve.shown || choosers.cards.shown) {
    while (toasts.children.length > 1) toasts.firstChild.remove();
  }
}

function chooserReady(chooser) {
  return chooser.shown !== '' && performance.now() >= chooser.liveAt;
}
let abilityReady = false;
let deathTimer = 0;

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
  pop(respawnButton, 1.08);
  listeners.respawn();
}

respawnButton.addEventListener('mousedown', (e) => e.preventDefault());
respawnButton.addEventListener('click', respawn);
$('death-home').addEventListener('click', () => listeners.home());

window.addEventListener('keydown', (e) => {
  if (!death.classList.contains('is-ready') || e.repeat) return;
  if (e.code !== 'Enter' && e.code !== 'NumpadEnter' && e.code !== 'Space') return;
  e.preventDefault();
  respawn();
});

function levelBurst() {
  pop(levelBadge, 1.8);
  xpFill.animate([{ filter: 'brightness(2.4)' }, { filter: 'brightness(1)' }], { duration: 520 });

  const ring = el('i', 'xp__ring');
  xpFx.append(ring);
  ring.animate(
    [{ transform: 'scale(.3)', opacity: 1 }, { opacity: 1, offset: 0.55 }, { transform: 'scale(3)', opacity: 0 }],
    { duration: 640, easing: 'cubic-bezier(.2, .7, .3, 1)' },
  ).onfinish = () => ring.remove();

  for (let i = 0; i < 14; i++) {
    const spark = el('i', 'xp__spark');
    const angle = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
    const reach = 64 + Math.random() * 56;
    xpFx.append(spark);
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

export const hud = {
  onPlay(cb) {
    listeners.play = cb;
  },

  onTour(cb) {
    listeners.tour = cb;
  },

  onLeaveTour(cb) {
    listeners.leaveTour = cb;
  },

  onPick(cb) {
    listeners.pick = cb;
  },

  onEvolve(cb) {
    listeners.evolve = cb;
  },

  onRespawn(cb) {
    listeners.respawn = cb;
  },

  onHome(cb) {
    listeners.home = cb;
  },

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

  setTouring(touring) {
    document.body.classList.toggle('is-touring', touring);
  },

  setHealth(hp, maxHp) {
    const pct = percent(hp, maxHp);
    healthFill.style.width = healthGhost.style.width = pct;
    setText(healthText, `${Math.max(0, Math.ceil(hp))} / ${Math.round(maxHp)}`);
    vitals.classList.toggle('is-low', hp / maxHp <= 0.3);
    if (hp < lastHp) shake(heart);
    lastHp = hp;
  },

  setXp(level, xp, need) {
    const capped = level >= LEVEL_CAP;
    xpFill.style.width = capped ? '100%' : percent(xp, need);
    setText(xpText, capped ? 'Max level' : `${fmt(Math.floor(xp))} / ${fmt(need)} xp`);
    if (level === lastLevel) return;
    levelText.textContent = level;
    if (level > lastLevel) levelBurst();
    lastLevel = level;
  },

  setLeaderboard(rows, myId) {
    const top = rows.slice(0, 10);
    const key = JSON.stringify([top, myId]);
    if (key === boardKey) return;
    boardKey = key;

    board.replaceChildren(...top.map((row, i) => {
      const li = el('li', 'row');
      li.classList.toggle('is-first', i === 0);
      li.classList.toggle('is-me', row.id === myId);
      const rank = el('span', 'row__rank');
      if (i === 0) rank.append(el('i', 'crown'));
      else rank.textContent = i + 1;
      const who = el('span', 'row__who');
      who.append(el('span', 'row__name', row.name));
      if (row.stars > 0) {
        const stars = el('i', 'row__stars');
        stars.style.setProperty('--n', row.stars);
        who.append(stars);
      }
      who.append(el('small', 'row__cls', row.cls));
      li.append(
        rank,
        who,
        el('span', 'row__level', row.level),
        el('span', 'row__score', fmt(row.score)),
      );
      return li;
    }));

    const myRank = top.findIndex((row) => row.id === myId);
    if (myRank !== -1 && myRank < lastRank) pop(board.children[myRank], 1.12);
    lastRank = myRank === -1 ? Infinity : myRank;
  },

  showCards(cards, left) {
    setText(chooseLeft, left > 1 ? `${left} picks left` : 'last pick');
    const key = cards.map((card) => card.id).join();
    if (key === offerKey) return;
    offerKey = key;
    picks.replaceChildren(...cards.map((card, i) => {
      const btn = el('button', `pick r${card.rarity}`);
      btn.type = 'button';
      btn.style.setProperty('--i', i);
      btn.append(
        el('span', 'pick__bg'),
        el('kbd', 'pick__key', i + 1),
        el('span', 'pick__rarity', RARITY_NAMES[card.rarity]),
        icon(card.id),
        el('span', 'pick__name', card.name),
        el('span', 'pick__desc', card.desc),
      );
      if (owned.has(card.id)) btn.append(el('span', 'pick__have', `have ${owned.get(card.id)}`));
      if (card.rarity === 2) btn.append(el('i', 'star pick__star'), el('i', 'star pick__star'));
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        pop(btn, 1.1);
        listeners.pick(i);
      });
      return btn;
    }));
    refreshChoosers();
  },

  hideCards() {
    offerKey = '';
    refreshChoosers();
  },

  cardsReady() {
    return chooserReady(choosers.cards);
  },

  showEvolve(options) {
    const key = options.map((option) => option.id).join();
    if (key === evolveKey) return;
    evolveKey = key;
    classes.style.setProperty('--n', options.length);
    evolveHint.replaceChildren('Pick your class. Press ', el('kbd', '', 1), ' to ', el('kbd', '', options.length));
    classes.replaceChildren(...options.map((option, i) => {
      const btn = el('button', 'class');
      btn.type = 'button';
      btn.style.setProperty('--i', i);
      btn.append(
        el('kbd', 'class__key', i + 1),
        el('span', 'class__name', option.name),
        el('span', 'class__desc', option.desc),
      );
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        pop(btn, 1.1);
        listeners.evolve(option.id);
      });
      return btn;
    }));
    refreshChoosers();
  },

  hideEvolve() {
    evolveKey = '';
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

  setClass(name) {
    setText(className, name);
  },

  setAbility(label, ready) {
    ability.classList.toggle('is-on', label !== null);
    if (label === null) {
      abilityReady = false;
      return;
    }
    const isReady = ready >= 1;
    setText(abilityLabel, label);
    abilityDial.style.setProperty('--ready', ready);
    abilityDial.classList.toggle('is-ready', isReady);
    if (isReady && !abilityReady) pop(abilityDial, 1.35);
    abilityReady = isReady;
  },

  setEvents(list) {
    while (events.children.length > list.length) events.lastChild.remove();
    list.forEach((item, i) => {
      if (i === events.children.length) {
        const chip = el('p', 'event');
        chip.append(el('span', ''), el('b', ''));
        events.append(chip);
      }
      const chip = events.children[i];
      const left = Math.max(0, Math.ceil(item.seconds));
      setText(chip.firstChild, item.label);
      setText(chip.lastChild, clock(left));
      chip.classList.toggle('is-ending', left <= 5);
    });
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
    setText(reignName, info.mine ? 'Your reign' : info.name);
    const atTop = info.stage >= 4;
    reignFill.style.width = atTop ? '100%' : percent(info.into, info.step);
    const resting = info.moonIn > 0 && info.into >= info.step;
    setText(reignText, atTop ? (info.mine ? 'Ascend!' : 'Max') : resting ? `Moon in ${Math.floor(info.moonIn / 60)}:${String(info.moonIn % 60).padStart(2, '0')}` : `${fmt(info.into)} / ${fmt(info.step)}`);
    setText(reignMult, `x${info.multiplier}`);
    if (info.stage === reignStage) return;
    [...reignStars.children].forEach((star, i) => star.classList.toggle('is-on', i < info.stage));
    if (info.stage > reignStage) pop(reignStars.children[info.stage - 1], 1.7);
    reignStage = info.stage;
  },

  setCharge(frac) {
    const on = frac !== null;
    if (on !== chargeOn) {
      chargeOn = on;
      charge.classList.toggle('is-on', on);
    }
    if (!on) return;
    const full = frac >= 1;
    if (full !== chargeFull) {
      chargeFull = full;
      charge.classList.toggle('is-full', full);
    }
    charge.style.setProperty('--charge', frac);
  },

  knockout(text, points) {
    while (knockouts.children.length > 2) knockouts.firstChild.remove();
    const node = el('div', 'knockout');
    node.append(el('span', 'knockout__text', text), el('b', 'knockout__points', points));
    node.addEventListener('animationend', (e) => {
      if (e.target === node) node.remove();
    });
    knockouts.append(node);
  },

  setTag(text) {
    tag.textContent = text;
  },

  setRegen(state, seconds) {
    const shown = state === 'wait' ? seconds.toFixed(1) : '';
    const key = `${state}${shown}`;
    if (key === regenKey) return;
    regenKey = key;
    if (state !== regenState) {
      regenState = state;
      regenTotal = 0;
      vitals.classList.toggle('is-waiting', state === 'wait');
      vitals.classList.toggle('is-healing', state === 'heal');
      if (state === 'heal') regenText.textContent = 'Healing';
    }
    if (state !== 'wait') return;
    regenTotal = Math.max(regenTotal, seconds);
    regenText.textContent = `Healing in ${shown}s`;
    regenRing.style.setProperty('--left', regenTotal > 0 ? (seconds / regenTotal).toFixed(3) : '0');
  },

  setBuild(cards) {
    const key = cards.map((card) => `${card.id}${card.count}`).join();
    if (key === buildKey) return;
    buildKey = key;
    const grown = [];
    build.replaceChildren(...cards.map((card) => {
      const chip = el('span', `chip r${card.rarity}`);
      chip.append(el('i', ''), card.name);
      if (card.count > 1) chip.append(el('b', '', `×${card.count}`));
      if (!(owned.get(card.id) >= card.count)) grown.push(chip);
      return chip;
    }));
    owned.clear();
    for (const card of cards) owned.set(card.id, card.count);
    for (const chip of grown) pop(chip, 1.25);
  },

  showDeath(byName, seconds, levelNow) {
    clearInterval(deathTimer);
    const endsAt = performance.now() + seconds * 1000;
    let shown = -1;
    const tick = () => {
      const left = Math.max(0, Math.ceil((endsAt - performance.now()) / 1000));
      if (left === shown) return;
      shown = left;
      deathCount.textContent = left;
      pop(deathCount, 1.4);
      if (left > 0) return;
      clearInterval(deathTimer);
      death.classList.add('is-ready');
    };
    deathBy.textContent = byName;
    deathLevel.textContent = levelNow;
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
    const room = choosers.evolve.shown || choosers.cards.shown ? 0 : 2;
    while (toasts.children.length > room) toasts.firstChild.remove();
    const node = el('div', 'toast', text);
    node.addEventListener('animationend', () => node.remove());
    toasts.append(node);
  },

  floater(text, x, y, kind) {
    const node = el('div', `floater k-${kind}`, text);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.style.setProperty('--drift', `${Math.round(Math.random() * 36 - 18)}px`);
    node.addEventListener('animationend', () => node.remove());
    floaters.append(node);
  },

  flashHurt() {
    hurt.animate(
      [{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 0 }],
      { duration: 520, easing: 'ease-out' },
    );
  },

  banner(title, subtitle, kind) {
    const node = el('div', `banner__show b-${kind}`);
    const heading = el('h2', 'banner__title');
    let i = 0;
    for (const word of title.split(' ')) {
      const group = el('span', 'banner__word');
      for (const ch of word) {
        const letter = el('span', '', ch);
        letter.style.setProperty('--i', i++);
        group.append(letter);
      }
      heading.append(group, ' ');
    }
    const text = el('div', 'banner__text');
    text.append(heading, el('p', 'banner__sub', subtitle));
    if (BANNER_ICON[kind]) node.append(el('i', `${BANNER_ICON[kind]} banner__icon`));
    node.append(el('div', 'banner__band'), text);
    node.addEventListener('animationend', (e) => {
      if (e.animationName === 'banner-life') node.remove();
    });
    bannerRoot.replaceChildren(node);
  },

  killFeed(text) {
    while (feed.children.length > 3) feed.firstChild.remove();
    const line = el('li', 'feed__line', text);
    line.addEventListener('animationend', () => line.remove());
    feed.append(line);
  },

  setBoss(name, hp, maxHp) {
    setText(bossName, name);
    bossFill.style.width = bossGhost.style.width = percent(hp, maxHp);
    setText(bossText, `${fmt(Math.max(0, Math.ceil(hp)))} / ${fmt(Math.round(maxHp))}`);
    if (hp < lastBossHp && bossFace.getAnimations().length === 0) shake(bossFace);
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
