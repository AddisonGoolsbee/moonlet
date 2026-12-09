import { audio as sound } from './audio.js';

const SHOOT = { longshot: 'shootHeavy', skywire: 'shootHeavy', orbiter: 'shootHeavy', sprayer: 'shootSpray', hedgehog: 'shootSpray', gatling: 'shootSpray', lobber: 'shootLob', gloop: 'shootGloop', bertha: 'boulder' };
const BREAK = { pine: 'breakTree', oak: 'breakTree', elder: 'breakTree', palm: 'breakTree', boom: 'breakBush', crystal: 'breakCrystal', mega: 'breakCrystal' };
export const HIT = { pine: 'hitTree', oak: 'hitTree', elder: 'hitTree', palm: 'hitTree', boom: 'hitFlesh', crystal: 'hitCrystal', mega: 'hitCrystal' };
let xpAt = 0;
export const sfx = {
  fire: (v, cls) => play(SHOOT[cls] || 'shoot', v),
  breakNode: (type, v) => play(BREAK[type] || 'breakRock', v),
  hitNode: (type) => play(HIT[type] || 'hitRock', 0.5),
  xp: () => {
    const now = performance.now();
    if (now - xpAt < 400) return;
    xpAt = now;
    play('xp', 0.5);
  },
};

export function initSound() {
  for (const type of ['visibilitychange', 'blur', 'focus']) window.addEventListener(type, syncPaused);
}

const syncPaused = () => sound.setPaused(document.hidden || !document.hasFocus());
export const play = (name, volume = 1, pitch = 1) => {
  if (volume > 0.03) sound.play(name, { volume: Math.min(1, volume), pitch });
};
