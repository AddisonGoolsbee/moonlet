import { R, SHOT_KIND, SHOT_CANCEL, LAUNCH_FADE, shotAltitude } from './world.js';

export const SHOT_STEP = 0.6;
export const CLASH_CELLS = Math.floor((2 * R) / 9);

export const clashIndex = (v) => Math.min(CLASH_CELLS - 1, Math.max(0, Math.floor(((v + 1) * CLASH_CELLS) / 2)));
export const clashKey = (x, y, z) => x + CLASH_CELLS * (y + CLASH_CELLS * z);

export const altitudeOf = (shot, travelled) => shotAltitude(travelled, shot.rg, shot.lift) + shot.h0 * Math.max(0, 1 - travelled / LAUNCH_FADE);
export const overlaps = (alt, radius, bottom, top) => alt - radius <= top && alt + radius >= bottom;

export function settleClash(a, b, da, db) {
  if (a.kind === SHOT_KIND.moon || b.kind === SHOT_KIND.moon) return null;
  const rockA = a.kind === SHOT_KIND.boulder, rockB = b.kind === SHOT_KIND.boulder;
  if (rockA && rockB) return null;
  if (rockA || rockB) return rockA ? [b, db, a, da, false] : [a, da, b, db, false];
  const [weak, dw, strong, ds] = a.damage <= b.damage ? [a, da, b, db] : [b, db, a, da];
  if (strong.damage < SHOT_CANCEL.ratio * weak.damage) return null;
  strong.damage -= weak.damage;
  return [weak, dw, strong, ds, strong.damage <= 0 || strong.damage < SHOT_CANCEL.survive * strong.damage0];
}
