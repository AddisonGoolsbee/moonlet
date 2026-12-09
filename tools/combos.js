#!/usr/bin/env node
// Measures every upgrade card on every class: mirror duels where one side holds the card for certain and both fill the rest of their picks at random.
// A card worth an average pick wins 50%. node tools/combos.js --levels 10,20 --games 192 --jobs 40 [--out combos.json] [--flag 62]
import fs from 'node:fs';
import { CARDS, CLASSES } from '../shared/world.js';
import { play, classesAt } from './arena.js';

const rest = process.argv.slice(2);
const flag = (name, fallback) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback);
const LEVELS = flag('levels', '10,20').split(',').map(Number), GAMES = Number(flag('games', 192)), FLAG = Number(flag('flag', 62)) / 100;
const WORLDS = [11, 23, 37, 41, 53, 67], SPOTS = ['open', 'water', 'volcano', 'trees'], SKILL = flag('skill', 'human');

const specs = [];
for (const level of LEVELS) {
  for (const cls of classesAt(level)) {
    for (const card of CARDS) {
      if (CLASSES[cls].bans?.includes(card.id)) continue;
      for (let k = 0; k < GAMES; k++) {
        const holder = { cls, level, cards: true, deck: [card.id], skill: SKILL }, plain = { cls, level, cards: true, skill: SKILL };
        specs.push({ world: WORLDS[Math.floor(k / 2) % WORLDS.length], game: { mode: 'duel', level, card: card.id, holds: k % 2, spot: SPOTS[Math.floor(k / 12) % SPOTS.length], fighters: k % 2 ? [plain, holder] : [holder, plain] } });
      }
    }
  }
}
const results = await play(specs);
if (flag('out')) fs.writeFileSync(flag('out'), JSON.stringify(results));

const pad = (text, n) => String(text).padStart(n);
for (const level of LEVELS) {
  const classes = classesAt(level), odd = [];
  console.log(`\nLevel ${level}: win rate % of the side holding the card in a mirror duel (${GAMES} games per cell, a draw counts as half, ${SKILL} aim)`);
  console.log(pad('card', 11) + classes.map((cls) => pad(cls.slice(0, 7), 8)).join('') + pad('mean', 8));
  for (const card of CARDS) {
    const cells = classes.map((cls) => {
      const games = results.filter((r) => r.level === level && r.card === card.id && r.fighters[0].cls === cls);
      if (!games.length) return null;
      const rate = games.reduce((sum, r) => sum + 2 - r.places[r.holds], 0) / games.length;
      if (rate >= FLAG || rate <= 1 - FLAG) odd.push(`${cls} + ${card.name} ${Math.round(rate * 100)}%`);
      return rate;
    });
    const held = cells.filter((rate) => rate !== null);
    console.log(pad(card.id, 11) + cells.map((rate) => pad(rate === null ? '-' : Math.round(rate * 100), 8)).join('') + pad(Math.round((held.reduce((a, b) => a + b, 0) / held.length) * 100), 8));
  }
  console.log(`at or past ${FLAG * 100}% either way: ${odd.length ? odd.join(', ') : 'none'}`);
}
