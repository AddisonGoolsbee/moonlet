import { RESOURCES, UPGRADES } from '/shared/world.js';

const NAME_KEY = 'moonlet.name';
const SPRING = 'cubic-bezier(.34, 1.56, .64, 1)';
const ICON_PARTS = { wood: 1, stone: 1, berry: 3, iron: 1, gold: 1, crystal: 2 };
const KINDS = Object.keys(UPGRADES);

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');

function el(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(res) {
  const node = el('span', `ico ico-${res}`);
  for (let i = 0; i < ICON_PARTS[res]; i++) node.append(el('i', ''));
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

const root = $('hud');
const start = $('start');
const nameInput = $('name');
const statusText = $('status');
const scoreText = $('score');
const vitals = $('vitals');
const heart = $('heart');
const healthFill = $('health-fill');
const healthGhost = $('health-ghost');
const healthText = $('health-text');
const board = $('board');
const death = $('death');
const deathBy = $('death-by');
const deathCount = $('death-count');
const toasts = $('toasts');
const floaters = $('floaters');
const hurt = $('hurt');

const listeners = { play() {}, upgrade() {} };

const slots = {};
for (const res of RESOURCES) {
  const chip = el('div', 'res is-empty');
  const num = el('b', 'res__n', '0');
  chip.append(icon(res), num);
  $('pack').append(chip);
  slots[res] = { chip, num, value: 0 };
}

const cards = {};
KINDS.forEach((kind, i) => {
  const btn = el('button', 'card');
  btn.type = 'button';
  const head = el('span', 'card__head');
  const pips = el('span', 'card__pips');
  for (let p = 1; p < UPGRADES[kind].names.length; p++) pips.append(el('i', ''));
  head.append(el('span', 'card__kind', kind), pips);
  const name = el('span', 'card__name');
  const cost = el('span', 'card__cost');
  const tag = el('span', 'card__tag');
  btn.append(el('kbd', 'card__key', i + 1), tag, head, name, cost);
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', () => {
    if (!cards[kind].ready) shake(btn);
    listeners.upgrade(kind);
  });
  $('shop').append(btn);
  cards[kind] = { btn, pips, name, cost, tag, level: -1, chips: [], ready: false };
});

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

let lastHp = 0;
let lastScore = 0;
let lastRank = Infinity;
let boardKey = '';
let deathTimer = 0;

export const hud = {
  onPlay(cb) {
    listeners.play = cb;
  },

  onUpgrade(cb) {
    listeners.upgrade = cb;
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

  setInventory(inv) {
    for (const res of RESOURCES) {
      const slot = slots[res];
      const value = inv[res];
      if (value === slot.value) continue;
      slot.num.textContent = fmt(value);
      slot.chip.classList.toggle('is-empty', value === 0);
      if (value > slot.value) pop(slot.chip);
      slot.value = value;
    }
  },

  setUpgrades(levels, inv) {
    for (const kind of KINDS) {
      const card = cards[kind];
      const up = UPGRADES[kind];
      const level = levels[kind];
      const cost = up.costs[level];

      if (level !== card.level) {
        if (card.level !== -1) pop(card.btn, 1.14);
        card.level = level;
        card.name.textContent = up.names[cost ? level + 1 : level];
        [...card.pips.children].forEach((pip, i) => pip.classList.toggle('is-on', i < level));
        card.btn.classList.toggle('is-max', !cost);
        card.tag.textContent = cost ? 'Ready' : 'Max';
        if (cost) {
          card.chips = Object.entries(cost).map(([res, need]) => {
            const node = el('span', 'cost');
            node.append(icon(res), el('b', '', need));
            return { node, res, need };
          });
          card.cost.replaceChildren(...card.chips.map((chip) => chip.node));
        } else {
          card.chips = [];
          card.cost.textContent = 'Fully upgraded';
        }
      }

      let ready = Boolean(cost);
      for (const chip of card.chips) {
        const short = inv[chip.res] < chip.need;
        chip.node.classList.toggle('is-short', short);
        if (short) ready = false;
      }
      if (ready && !card.ready) pop(card.btn, 1.1);
      card.ready = ready;
      card.btn.classList.toggle('is-ready', ready);
    }
  },

  setHealth(hp, maxHp) {
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    healthFill.style.width = healthGhost.style.width = `${pct}%`;
    healthText.textContent = `${Math.max(0, Math.ceil(hp))} / ${maxHp}`;
    vitals.classList.toggle('is-low', pct <= 30);
    if (hp < lastHp) shake(heart);
    lastHp = hp;
  },

  setScore(score) {
    if (score === lastScore) return;
    scoreText.textContent = fmt(score);
    if (score > lastScore) pop(scoreText);
    lastScore = score;
  },

  setLeaderboard(rows, myId) {
    const top = rows.slice(0, 8);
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
      li.append(rank, el('span', 'row__name', row.name), el('span', 'row__score', fmt(row.score)));
      return li;
    }));

    const myRank = top.findIndex((row) => row.id === myId);
    if (myRank !== -1 && myRank < lastRank) pop(board.children[myRank], 1.12);
    lastRank = myRank === -1 ? Infinity : myRank;
  },

  showDeath(byName, seconds) {
    clearInterval(deathTimer);
    const endsAt = performance.now() + seconds * 1000;
    let shown = -1;
    const tick = () => {
      const left = Math.max(0, Math.ceil((endsAt - performance.now()) / 1000));
      if (left === shown) return;
      shown = left;
      deathCount.textContent = left;
      pop(deathCount, 1.4);
    };
    deathBy.textContent = byName;
    tick();
    deathTimer = setInterval(tick, 100);
    death.classList.add('is-open');
  },

  hideDeath() {
    clearInterval(deathTimer);
    death.classList.remove('is-open');
  },

  toast(text) {
    for (const old of [...toasts.children]) {
      if (old.textContent === text) old.remove();
    }
    while (toasts.children.length > 2) toasts.firstChild.remove();
    const node = el('div', 'toast', text);
    node.addEventListener('animationend', () => node.remove());
    toasts.append(node);
  },

  floater(text, x, y, kind) {
    const node = el('div', `floater k-${kind}`, text);
    if (kind !== 'bad') node.append(icon(kind));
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

  setPlaying(playing) {
    root.classList.toggle('is-playing', playing);
  },
};
