#!/usr/bin/env node
// Measures every upgrade card on every class against the same class without it. Both sides fill the rest of their picks at random, so a card worth an average pick scores 50%.
// duel: mirror duels, one side holds the card for certain. ffa: four of the class among wild critters for 2 minutes, two of them hold the card; it shows what a card does against a crowd.
// node tools/combos.js [duel|ffa] --levels 10,20 --games 192 --jobs 40 [--only twin,rear] [--skill human] [--out combos.json] [--flag 62]
import fs from 'node:fs';
import { CARDS, CLASSES } from '../shared/world.js';
import { play, classesAt } from './arena.js';

const rest = process.argv.slice(2), MODE = rest[0] === 'ffa' ? 'ffa' : 'duel';
const flag = (name, fallback) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback);
const LEVELS = flag('levels', '10,20').split(',').map(Number), GAMES = Number(flag('games', MODE === 'ffa' ? 96 : 192)), FLAG = Number(flag('flag', 62)) / 100;
const WORLDS = [11, 23, 37, 41, 53, 67], SPOTS = ['open', 'water', 'volcano', 'trees'], SKILL = flag('skill', 'human');
const ONLY = flag('only', '').split(',').filter(Boolean), DECK = CARDS.filter((card) => !ONLY.length || ONLY.includes(card.id));

const specs = [];
for (const level of LEVELS) {
  for (const cls of classesAt(level)) {
    for (const card of DECK) {
      if (CLASSES[cls].bans?.includes(card.id)) continue;
      for (let k = 0; k < GAMES; k++) {
        const holder = { cls, level, cards: true, deck: [card.id], skill: SKILL }, plain = { cls, level, cards: true, skill: SKILL };
        const world = WORLDS[Math.floor(k / 2) % WORLDS.length], spot = SPOTS[Math.floor(k / 12) % SPOTS.length];
        if (MODE === 'ffa') specs.push({ world, game: { mode: 'ffa', level, card: card.id, holds: k % 2, spot, wild: true, limit: 120, fighters: k % 2 ? [plain, holder, plain, holder] : [holder, plain, holder, plain] } });
        else specs.push({ world, game: { mode: 'duel', level, card: card.id, holds: k % 2, spot, fighters: k % 2 ? [plain, holder] : [holder, plain] } });
      }
    }
  }
}
const results = await play(specs);
if (flag('out')) fs.writeFileSync(flag('out'), JSON.stringify(results));

// The holders' share of the fight: games won in a duel, opponents outlasted in a free-for-all.
const share = (r) => (MODE === 'duel' ? 2 - r.places[r.holds] : (8 - r.places[r.holds] - r.places[r.holds + 2]) / 6);
const dealt = (r) => (r.dealt[r.holds] + (MODE === 'ffa' ? r.dealt[r.holds + 2] : 0)) / Math.max(1, r.dealt.reduce((a, b) => a + b, 0));
const pad = (text, n) => String(text).padStart(n);
for (const level of LEVELS) {
  const classes = classesAt(level), odd = [];
  console.log(`\nLevel ${level}, ${MODE === 'duel' ? 'mirror duels' : 'four of a class among critters'}: ${MODE === 'duel' ? 'win rate' : 'share of the other three outlasted'} % of the side holding the card (${GAMES} games per cell, ${SKILL} aim); last column is its share of all damage dealt`);
  console.log(pad('card', 11) + classes.map((cls) => pad(cls.slice(0, 7), 8)).join('') + pad('mean', 8) + pad('damage', 8));
  for (const card of DECK) {
    const mine = results.filter((r) => r.level === level && r.card === card.id);
    const cells = classes.map((cls) => {
      const games = mine.filter((r) => r.fighters[0].cls === cls);
      if (!games.length) return null;
      const rate = games.reduce((sum, r) => sum + share(r), 0) / games.length;
      if (rate >= FLAG || rate <= 1 - FLAG) odd.push(`${cls} + ${card.name} ${Math.round(rate * 100)}%`);
      return rate;
    });
    const held = cells.filter((rate) => rate !== null);
    console.log(pad(card.id, 11) + cells.map((rate) => pad(rate === null ? '-' : Math.round(rate * 100), 8)).join('') + pad(Math.round((held.reduce((a, b) => a + b, 0) / held.length) * 100), 8) + pad(Math.round((mine.reduce((sum, r) => sum + dealt(r), 0) / mine.length) * 100), 8));
  }
  console.log(`at or past ${FLAG * 100}% either way: ${odd.length ? odd.join(', ') : 'none'}`);
}
