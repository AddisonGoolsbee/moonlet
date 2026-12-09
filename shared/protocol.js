export const PLAYER_ROW = { id: 0, p: 1, f: 4, y: 7, mv: 8, hp: 9, flags: 10 };

export const PLAYER_FLAG = {
  dead: 1,
  protected: 2,
  diving: 8,
  pilot: 16,
  healing: 32,
  shield: 64,
  chilled: 128,
  stasis: 256,
  surging: 512,
  gliding: 1024,
  burning: 2048,
  dashing: 4096,
};

export function encodeFlags(bits, on) {
  let flags = 0;
  for (const k in on) if (on[k]) flags |= bits[k];
  return flags;
}

export function decodeFlags(bits, flags) {
  const on = {};
  for (const k in bits) on[k] = (flags & bits[k]) !== 0;
  return on;
}
