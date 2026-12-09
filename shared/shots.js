import { R, SHOT_KIND, LAUNCH_FADE, shotAltitude } from './world.js';

export const SHOT_STEP = 0.6;
export const QUILL_BARRELS = 8;
export const CLASH_CELLS = Math.floor((2 * R) / 9);

export const clashIndex = (v) => Math.min(CLASH_CELLS - 1, Math.max(0, Math.floor(((v + 1) * CLASH_CELLS) / 2)));
export const clashKey = (x, y, z) => x + CLASH_CELLS * (y + CLASH_CELLS * z);

export const altitudeOf = (shot, travelled) => shotAltitude(travelled, shot.rg, shot.lift) + shot.h0 * Math.max(0, 1 - travelled / LAUNCH_FADE);
const PASSES = new Set([SHOT_KIND.moon, SHOT_KIND.ember]);
export const overlaps = (alt, radius, bottom, top) => alt - radius <= top && alt + radius >= bottom;

// A shot's health starts at the damage it was fired with. The healthier shot wins a clash and pays the loser's health for it; equals end each other.
// Boulders flatten every shot for free, and moon rocks and fireballs pass through all of them.
export function settleClash(a, b, da, db) {
  if (PASSES.has(a.kind) || PASSES.has(b.kind)) return null;
  const rockA = a.kind === SHOT_KIND.boulder, rockB = b.kind === SHOT_KIND.boulder;
  if (rockA && rockB) return null;
  if (rockA || rockB) return rockA ? [b, db, a, da, false] : [a, da, b, db, false];
  const [weak, dw, strong, ds] = a.hp <= b.hp ? [a, da, b, db] : [b, db, a, da];
  strong.hp = Math.round((strong.hp - weak.hp) * 100) / 100;
  return [weak, dw, strong, ds, strong.hp <= 0];
}
