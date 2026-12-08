import { BASE_STATS, DARK_XP, LUCKY, REIGN } from '../shared/world.js';

const KEY = 'moonlet.coach';
const TIPS_KEY = 'moonlet.tips';
const WAIT_MS = 5000, CHEER_MS = 1100, ROOKIE_LEVEL = 3;
const fmt = (n) => n.toLocaleString('en-US');
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

const HINTS = [
  { id: 'move', need: 2, groups: [{ keys: ['W', 'A', 'S', 'D'], text: 'Move' }], touch: [{ keys: [], text: 'Left stick moves' }] },
  { id: 'shoot', groups: [{ keys: ['click'], text: 'Shoot' }, { keys: ['E'], text: 'Auto fire' }], touch: [{ keys: [], text: 'Right stick shoots' }] },
  { id: 'jump', groups: [{ keys: ['Space'], text: 'Jump' }], touch: [{ keys: [], text: 'Tap Jump' }] },
];

const FIRST_TIPS = [
  { id: 'auto', text: 'Press E for auto fire.', when: (s) => !s.touch && !s.auto },
];

const TIPS = [
  ['dodge', 'Jump to dodge. Shots pass under you while you are in the air.'],
  ['dive', 'Dive in water for a quick escape. Nothing can hit you under, but you are exposed when you surface.'],
  ['hopper', 'Pink hoppers are hard to hit and pay well for it.'],
  ['geyser', 'A geyser throws you sky high, out of reach of every shot.'],
  ['wormhole', 'A wormhole drops you through the planet to the far side. A clean getaway.'],
  ['golden', `Golden trees and rocks pay ${LUCKY.xp} times as much.`],
  ['springs', 'Hot springs heal you fast, but you cannot shoot while you soak.'],
  ['pod', 'Shoot a red pod next to an enemy. The blast hurts them, never you.'],
  ['big', 'Big trees and big rocks pay several times what small ones do.'],
  ['night', `The dark side pays ${Math.round((DARK_XP - 1) * 100)}% more. Critters there are faster and meaner.`],
  ['meteor', 'Meteors only fall on the dark side. You always start in the sun.'],
  ['bounty', 'The crown holder is worth a bigger bounty. Gang up on them.'],
  ['regen', `You heal after ${BASE_STATS.regenDelay} seconds without taking a hit. Break off and come back.`],
];

const read = (key) => new Set(JSON.parse(localStorage.getItem(key) || '[]'));
const write = (key, set) => localStorage.setItem(key, JSON.stringify([...set]));

const learned = read(KEY);
const told = read(TIPS_KEY);
const progress = {};
let shown = null, idle = 0, cheerUntil = 0, last = 0;

const next = () => HINTS.find((hint) => !learned.has(hint.id)) || null;

function view(hint, s) {
  return { id: hint.id, groups: s.touch ? hint.touch : hint.groups, cheer: cheerUntil > 0 };
}

export const coach = {
  begin() {
    if (!cheerUntil) shown = null;
    idle = 0;
  },

  did(id, amount = 1) {
    if (learned.has(id)) return;
    const hint = HINTS.find((h) => h.id === id);
    progress[id] = (progress[id] || 0) + amount;
    if (progress[id] < (hint.need || 1)) return;
    learned.add(id);
    write(KEY, learned);
    idle = 0;
    if (shown === hint) cheerUntil = performance.now() + CHEER_MS;
  },

  update(now, s) {
    const dt = Math.min(200, now - last);
    last = now;
    if (cheerUntil) {
      if (now < cheerUntil) return view(shown, s);
      cheerUntil = 0;
      shown = null;
    }
    if (!s.active) return null;
    if (shown) return view(shown, s);
    const hint = next();
    if (!hint) return null;
    idle += dt;
    if (idle < WAIT_MS) return null;
    shown = hint;
    return view(shown, s);
  },

  rookie(level) {
    if (level >= ROOKIE_LEVEL && !learned.has('grown')) {
      learned.add('grown');
      write(KEY, learned);
    }
    return !learned.has('grown');
  },

  heard(id) {
    if (told.has(id)) return;
    told.add(id);
    write(TIPS_KEY, told);
  },

  goal(s) {
    if (s.passed) return { icon: 'star', text: `Passed ${s.passed.name}. Now ${ordinal(s.passed.place)}`, pop: true };
    if (s.ascend) return { icon: 'moonface', text: 'You can become the Moon' };
    if (s.mine) {
      const left = REIGN.stages - s.stage;
      if (s.resting) return { icon: 'crown', text: 'Keep the crown until the Moon wakes' };
      return left > 0 ? { icon: 'crown', text: `Keep the crown: ${left} more ${left === 1 ? 'star' : 'stars'} and you become the Moon` } : null;
    }
    if (s.above) return { icon: s.place === 2 ? 'crown' : 'star', text: `Pass ${s.above}: ${fmt(s.gap)} more` };
    return { icon: 'crown', text: 'Score first to take the crown' };
  },

  tip(s) {
    const first = FIRST_TIPS.find((tip) => !told.has(tip.id) && tip.when(s));
    let fresh = TIPS.filter(([id]) => !told.has(id));
    if (!first && !fresh.length) {
      for (const [id] of TIPS) told.delete(id);
      fresh = TIPS;
    }
    const [id, text] = first ? [first.id, first.text] : fresh[Math.floor(Math.random() * fresh.length)];
    told.add(id);
    write(TIPS_KEY, told);
    return text;
  },
};
