import { BASE_STATS, EVOLVE_LEVELS, LUCKY, REIGN } from '../shared/world.js';

const KEY = 'moonlet.coach';
const SETTLE_MS = 1400, READ_MS = 2400, CHEER_MS = 2200, GAP_MS = 700;
const fmt = (n) => n.toLocaleString('en-US');

const LESSONS = [
  {
    id: 'move', keys: ['W', 'A', 'S', 'D'], need: 6,
    title: 'Move', note: 'Look around with the mouse', done: 'You got it',
    touch: { title: 'Left stick moves', note: 'Right stick looks around' },
  },
  {
    id: 'shoot', keys: ['mouse'],
    title: 'Aim at anything', note: 'You shoot on your own. Trees, rocks and critters all break into xp', done: 'That was xp. Fill the bar to level up',
    manual: { keys: ['click'], title: 'Hold to shoot', note: 'Trees, rocks and critters all break into xp' },
  },
  {
    id: 'jump', keys: ['Space'], patience: 20,
    title: 'Jump over shots', note: 'They pass under you in the air', done: 'Shots cannot hit you up there',
    touch: { title: 'Tap Jump to hop over shots', note: 'They pass under you in the air' },
  },
  {
    id: 'crown', icon: 'crown', patience: 11, level: 3,
    title: 'Take the crown', note: `Top score wears it. Hold it for ${REIGN.stages} stars and you become the Moon`,
  },
];

const TIPS = [
  'Jump to dodge. Shots pass under you while you are in the air.',
  'Dive in water for a quick escape. Nothing can hit you under, but you are exposed when you surface.',
  'Pink hoppers are hard to hit and pay well for it.',
  'A geyser throws you sky high, out of reach of every shot.',
  'A wormhole drops you through the planet to the far side. A clean getaway.',
  `Golden trees and rocks give ${LUCKY.xp} times the xp.`,
  'Hot springs heal you fast, but you cannot shoot while you soak.',
  'Shoot a red pod next to an enemy. The blast hurts them, never you.',
  'Big trees and big rocks pay several times what small ones do.',
  'Critters get faster and meaner at night. Stay on the sunny side while you are small.',
  'The crown holder is worth a bigger bounty. Gang up on them.',
  `You heal after ${BASE_STATS.regenDelay} seconds without taking a hit. Break off and come back.`,
  'Your hits do more damage to explorers above your level.',
];

const learned = new Set(JSON.parse(localStorage.getItem(KEY) || '[]'));
let current = null, progress = 0, shown = 0, cheerUntil = 0, waitUntil = 0, last = 0, bag = [];

function learn(lesson) {
  learned.add(lesson.id);
  localStorage.setItem(KEY, JSON.stringify([...learned]));
}

function view(lesson, s, cheered) {
  const text = s.touch && lesson.touch ? lesson.touch : !s.auto && lesson.manual ? lesson.manual : lesson;
  return {
    id: lesson.id,
    keys: s.touch ? [] : text.keys || lesson.keys || [],
    icon: lesson.icon,
    title: cheerUntil ? lesson.done : text.title,
    note: cheerUntil ? '' : text.note,
    cheer: cheerUntil > 0,
    cheered,
    step: LESSONS.indexOf(lesson),
    steps: LESSONS.length,
  };
}

export const coach = {
  begin(now) {
    current = null;
    cheerUntil = 0;
    waitUntil = now + SETTLE_MS;
  },

  did(id, amount = 1) {
    if (current && current.id === id && !cheerUntil) progress += amount;
  },

  update(now, s) {
    const dt = Math.min(200, now - last);
    last = now;
    if (cheerUntil && now >= cheerUntil) {
      current = null;
      cheerUntil = 0;
      waitUntil = now + GAP_MS;
    }
    if (!s.active) return null;
    if (!current && now >= waitUntil) {
      current = LESSONS.find((lesson) => !learned.has(lesson.id) && s.level >= (lesson.level || 1)) || null;
      progress = shown = 0;
    }
    if (!current) return null;
    if (cheerUntil) return view(current, s, false);
    shown += dt;
    if (progress >= (current.need || 1) && shown >= READ_MS) {
      learn(current);
      cheerUntil = now + CHEER_MS;
      return view(current, s, true);
    }
    if (current.patience && shown > current.patience * 1000) {
      learn(current);
      current = null;
      waitUntil = now + GAP_MS;
      return null;
    }
    return view(current, s, false);
  },

  goal(s) {
    if (s.ascend) return { icon: 'moonface', text: 'You can become the Moon' };
    if (s.mine) {
      const left = REIGN.stages - s.stage;
      if (s.resting) return { icon: 'crown', text: 'Keep the crown until the Moon wakes' };
      return left > 0 ? { icon: 'crown', text: `Keep the crown: ${left} more ${left === 1 ? 'star' : 'stars'} and you become the Moon` } : null;
    }
    if (s.tier < EVOLVE_LEVELS.length) return { icon: 'star', text: `${s.tier ? 'Evolve again' : 'Evolve'} at level ${EVOLVE_LEVELS[s.tier]}` };
    if (s.leader) return { icon: 'crown', text: `Take the crown: ${fmt(s.gap)} to pass ${s.leader}` };
    return { icon: 'crown', text: 'Score first to take the crown' };
  },

  tip() {
    if (!bag.length) bag = TIPS.map((text) => [Math.random(), text]).sort((a, b) => a[0] - b[0]).map(([, text]) => text);
    return bag.pop();
  },
};
