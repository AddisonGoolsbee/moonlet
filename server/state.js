import { CLI } from './config.js';

export const clock = { ms: 1e6, now: CLI ? () => clock.ms : () => Date.now() };
export const arena = { world: true, wild: false };
export const reign = { id: 0, into: 0, stage: 0, huntIn: 0, barrageIn: 0, podIn: 0, pods: [], woke: false };
export const falling = [];
export const tally = { chosen: {}, kills: {}, deaths: {}, xp: {}, minutes: {}, causes: {}, harm: {} };
export const bump = (table, key, n = 1) => {
  table[key] = (table[key] || 0) + n;
};

export const conns = new Set();
export const players = new Map();
export const shots = new Map();
export const critters = new Map();
export const zones = new Map();
export const sun = [0, 0, 0];
export const state = {
  rosterDirty: false, critterReach: 0, crittersMoved: true, timed: null, meteor: null, sea: 0, goldenId: 0, boss: null, moonFreeAt: 0, ship: null, bubbles: [],
};
