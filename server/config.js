import os from 'node:os';
import { configureWorld, mulberry32, CLASSES, ABILITY, CRITTERS } from '../shared/world.js';

export const ROOM = process.env.MOONLET_ROOM ? JSON.parse(process.env.MOONLET_ROOM) : null;
export const SETTINGS = ROOM?.settings;
if (SETTINGS) configureWorld(SETTINGS);

export const ARGV = process.argv.slice(2);
export const option = (name) => (ARGV.includes(`--${name}`) ? ARGV[ARGV.indexOf(`--${name}`) + 1] : undefined);
export const CLI = ['duel', 'matrix', 'gap', 'ffa', 'arena', 'worker', 'cards', 'threat', 'critters'].find((mode) => ARGV.includes(`--${mode}`));
const CARDS_SEED = 4242;
export const SEED = Number(option('seed') || process.env.SEED || (CLI === 'cards' ? CARDS_SEED : Math.floor(Math.random() * 1e6)));
if (CLI) Math.random = mulberry32(SEED);
if (CLI) os.setPriority(os.constants.priority.PRIORITY_LOW);
const TUNE_ROOTS = { classes: CLASSES, ability: ABILITY, critters: CRITTERS };
for (const [key, value] of Object.entries(CLI ? JSON.parse(process.env.MOONLET_TUNE ?? '{}') : {})) {
  const path = key.split('.'), last = path.pop(), at = path.slice(1).reduce((o, k) => o?.[k], TUNE_ROOTS[path[0]]);
  if (!at || (!(last in at) && path.at(-1) !== 'mods')) throw new Error(`unknown tune ${key}`);
  at[last] = value;
}
