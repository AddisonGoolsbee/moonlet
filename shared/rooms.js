import { EVENTS } from './world.js';

export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{5}$/;

export const BOT_DIFFICULTY = [
  { name: 'Easiest', mix: 'rookie' },
  { name: 'Easy', mix: 'rookie,regular,rookie,veteran,rookie,regular' },
  { name: 'Normal', mix: 'rookie,regular,veteran,regular' },
  { name: 'Hard', mix: 'veteran,regular,veteran,rookie,veteran,regular' },
  { name: 'Hardest', mix: 'ace,veteran,regular,veteran,ace,veteran' },
];

export const ROOM_SETTINGS = {
  bots: { label: 'Bots', min: 0, max: 20, step: 1, value: 6, show: (v) => `${v}` },
  difficulty: { label: 'Bot difficulty', min: 0, max: BOT_DIFFICULTY.length - 1, step: 1, value: 2, show: (v) => BOT_DIFFICULTY[v].name },
  players: { label: 'Player limit', min: 2, max: 16, step: 1, value: 8, show: (v) => `${v}` },
  size: { label: 'World size', min: 0.5, max: 1.5, step: 0.1, value: 1, show: (v) => `${Math.round(v * 100)}%` },
  water: { label: 'Water', min: 0, max: 70, step: 5, value: 25, show: (v) => `${v}%` },
  resources: { label: 'Resources', min: 0.25, max: 2, step: 0.25, value: 1, show: (v) => `${v}x` },
  critters: { label: 'Critters', min: 0, max: 3, step: 0.25, value: 1, show: (v) => (v ? `${v}x` : 'None') },
  xp: { label: 'Points', min: 0.5, max: 5, step: 0.25, value: 1, show: (v) => `${v}x` },
  events: { label: 'Event frequency', min: 0, max: 4, step: 0.25, value: 1, show: (v) => (v ? `${v}x` : 'Off') },
  day: { label: 'Day length', min: 2, max: 20, step: 1, value: 6, show: (v) => `${v} min` },
};

export const EVENT_NAMES = {
  meteor: 'Meteor shower', hill: 'King of the hill', swarm: 'Swarm', rush: 'Gold rush', ship: 'Crashed ship', flood: 'Flood',
  gold: 'Golden critter', gravity: 'Low gravity', quake: 'Earthquake', moon: 'Moon boss', eclipse: 'Eclipse', bounty: 'Bounty',
  shuffle: 'Shuffle', fog: 'Fog', potato: 'Hot potato', blackhole: 'Black hole', giant: 'Giant', lavagolem: 'Lava golem',
};

export function cleanSettings(raw) {
  const given = raw !== null && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [key, spec] of Object.entries(ROOM_SETTINGS)) {
    const v = Number(given[key]);
    if (!Number.isFinite(v)) {
      out[key] = spec.value;
      continue;
    }
    const snapped = spec.min + Math.round((Math.min(spec.max, Math.max(spec.min, v)) - spec.min) / spec.step) * spec.step;
    out[key] = Math.round(snapped * 100) / 100;
  }
  out.eventList = Array.isArray(given.eventList) ? EVENTS.cycle.filter((k) => given.eventList.includes(k)) : [...EVENTS.cycle];
  return out;
}
