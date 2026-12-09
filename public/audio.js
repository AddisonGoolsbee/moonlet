import { mulberry32 } from '../shared/world.js';

let Tone = null, getContext = null, setContext = null;

const MAX_VOICES = 24;
const MUSIC_GAIN = 0.2;
const SFX_GAIN = 0.55;
const FADE = 1.5;

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const mod = (a, n) => ((a % n) + n) % n;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const rnd = (n) => Math.floor(Math.random() * n);
const pick = (list) => list[rnd(list.length)];
const fold = (midi, floor) => floor + mod(midi - floor, 12);
const bounce = (i, n) => (mod(i, 2 * n - 2) < n ? mod(i, 2 * n - 2) : 2 * n - 2 - mod(i, 2 * n - 2));

function noiseBuffer(ctx, rand) {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;
  return buf;
}

function echoSend(ctx, dest) {
  const input = ctx.createGain(), delay = ctx.createDelay(1), feedback = ctx.createGain(), damp = ctx.createBiquadFilter();
  input.gain.value = 0.4 * MUSIC_GAIN;
  feedback.gain.value = 0.42;
  damp.type = 'lowpass';
  damp.frequency.value = 2400;
  input.connect(delay).connect(damp).connect(feedback).connect(delay);
  damp.connect(dest);
  return { input, delay };
}

function reverbSend(ctx, dest, rand) {
  const input = ctx.createGain(), verb = ctx.createConvolver(), damp = ctx.createBiquadFilter();
  const len = Math.floor(ctx.sampleRate * 1.4), impulse = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = impulse.getChannelData(c);
    for (let i = 0; i < len; i++) data[i] = (rand() * 2 - 1) * (1 - i / len) ** 3;
  }
  verb.buffer = impulse;
  input.gain.value = 0.7;
  damp.type = 'lowpass';
  damp.frequency.value = 3000;
  input.connect(verb).connect(damp).connect(dest);
  return input;
}

function voice(kit, out, t, p) {
  return { ctx: kit.ctx, buf: kit.buf, rand: kit.rand, echo: kit.echo, verb: kit.verb, samples: kit.samples, out, t, p, end: t, srcs: [] };
}

function sweep(param, f, mul, t, dur) {
  if (typeof f === 'number') {
    param.setValueAtTime(f * mul, t);
    return;
  }
  param.setValueAtTime(f[0] * mul, t);
  for (let i = 1; i < f.length; i++) param.exponentialRampToValueAtTime(f[i] * mul, t + (dur * i) / (f.length - 1));
}

function envelope(ctx, t, dur, vol, atk, hold) {
  const amp = ctx.createGain(), g = amp.gain;
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(vol, t + atk);
  g.setValueAtTime(vol, t + atk + hold);
  g.exponentialRampToValueAtTime(0.0001, t + dur);
  return amp;
}

function track(v, src, end) {
  src.stop(end + 0.02);
  v.srcs.push(src);
  v.end = Math.max(v.end, end);
}

function wobble(v, param, [rate, depth], base, t, dur) {
  const lfo = v.ctx.createOscillator(), amount = v.ctx.createGain();
  lfo.frequency.value = rate;
  amount.gain.value = depth * base * v.p;
  lfo.connect(amount).connect(param);
  lfo.start(t);
  track(v, lfo, t + dur);
}

function lowpass(ctx, f, t, dur) {
  const filter = ctx.createBiquadFilter();
  sweep(filter.frequency, f, 1, t, dur);
  return filter;
}

function tone(v, type, f, dur, vol, { at = 0, atk = 0.004, hold = 0, det = 0, vib, lp, echo = false, verb = false } = {}) {
  const t = v.t + at, osc = v.ctx.createOscillator(), amp = envelope(v.ctx, t, dur, vol, atk, hold);
  osc.type = type;
  osc.detune.value = det;
  sweep(osc.frequency, f, v.p, t, dur);
  if (vib) wobble(v, osc.frequency, vib, typeof f === 'number' ? f : f[0], t, dur);
  if (lp) osc.connect(lowpass(v.ctx, lp, t, dur)).connect(amp);
  else osc.connect(amp);
  amp.connect(v.out);
  if (echo) amp.connect(v.echo);
  if (verb) amp.connect(v.verb);
  osc.start(t);
  track(v, osc, t + dur);
}

function noise(v, kind, f, dur, vol, { at = 0, atk = 0.004, hold = 0, q = 0.8, verb = false } = {}) {
  const t = v.t + at, src = v.ctx.createBufferSource(), filter = v.ctx.createBiquadFilter();
  src.buffer = v.buf;
  src.loop = true;
  src.playbackRate.value = v.p;
  filter.type = kind;
  filter.Q.value = q;
  sweep(filter.frequency, f, v.p, t, dur);
  const amp = envelope(v.ctx, t, dur, vol, atk, hold);
  src.connect(filter).connect(amp).connect(v.out);
  if (verb) amp.connect(v.verb);
  src.start(t, v.rand() * 1.9);
  track(v, src, t + dur);
}

// A recording from public/sounds; silent until it has loaded.
function sample(v, file) {
  const buffer = v.samples[file];
  if (!buffer) return;
  const src = v.ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = v.p;
  src.connect(v.out);
  src.start(v.t);
  track(v, src, v.t + buffer.duration / v.p);
}

function choose(v, list) {
  return list[Math.floor(v.rand() * list.length)];
}

function seq(v, type, midis, gap, dur, vol, at = 0) {
  midis.forEach((m, i) => tone(v, type, hz(m), dur, vol, { at: at + i * gap }));
}

function brass(v, midis, at, dur, vol = 0.09) {
  for (const m of midis) tone(v, 'sawtooth', hz(m), dur, vol, { at, atk: 0.015, hold: dur * 0.5, lp: [900, 3200, 1400] });
}

const SPARKLE_NOTES = [96, 98, 100, 103, 105, 108];

function sparkles(v, count, at, span, vol = 0.07) {
  for (let i = 0; i < count; i++) tone(v, 'sine', hz(choose(v, SPARKLE_NOTES)), 0.25, vol, { at: at + v.rand() * span });
}

function bubbles(v, count, at, vol = 0.1) {
  for (let i = 0; i < count; i++) {
    const f = 420 + v.rand() * 500;
    tone(v, 'sine', [f, f * 1.8], 0.045, vol, { at: at + i * 0.055 + v.rand() * 0.02 });
  }
}

function rubble(v, count, at, gap, f, vol) {
  for (let i = 0; i < count; i++) {
    noise(v, 'bandpass', f * (0.6 + v.rand() * 0.9), 0.08, vol * (1 - (i / count) * 0.6), { at: at + i * gap + v.rand() * gap * 0.5, q: 3 });
  }
}

const SAMPLES = ['break-crystal', 'swim-enter', 'ship-crash', 'potato-blast'];

const SHOT_NOTES = [64, 67, 69, 72, 74];
const RAISE_CHORDS = [[57, 64, 69, 72], [60, 67, 72, 76], [62, 69, 74, 76], [64, 69, 76, 79]];

function pluck(v, midi, dur, vol, { bright = 2000, bend = 1, vib } = {}) {
  const f = hz(midi);
  tone(v, 'sawtooth', [f * bend, f, f], dur, vol, { atk: 0.002, lp: [bright, f * 1.1], vib, verb: true });
  tone(v, 'sine', [(f * bend) / 2, f / 2, f / 2], dur * 0.7, vol, { verb: true });
}

function thump(v, at, vol, f = 130, dur = 0.3) {
  tone(v, 'sine', [f, f * 0.28], dur, vol, { at });
  noise(v, 'lowpass', [f * 9, f], dur * 0.8, vol * 0.7, { at });
}

const FX = {
  shoot(v) {
    pluck(v, choose(v, SHOT_NOTES), 0.14, 0.15);
    noise(v, 'lowpass', 1800, 0.015, 0.1);
  },
  shootHeavy(v) {
    pluck(v, choose(v, SHOT_NOTES) - 12, 0.32, 0.17, { bright: 1400 });
    tone(v, 'sine', [150, 60], 0.14, 0.3);
    noise(v, 'lowpass', [900, 200], 0.06, 0.18);
  },
  shootLob(v) {
    const f = hz(choose(v, SHOT_NOTES)), d = 0.24 + v.rand() * 0.05;
    tone(v, 'sawtooth', [f / 2, f, f], d, 0.13, { verb: true, atk: 0.002, lp: [1000, 1800 + v.rand() * 400, f * 1.1] });
    tone(v, 'sine', [f / 4, f / 2, f / 2], d * 0.8, 0.16, { verb: true, atk: 0.002 });
    noise(v, 'lowpass', 900, 0.03, 0.12, { atk: 0.001 });
  },
  shellLand(v) {
    const n = choose(v, SHOT_NOTES) - 24, f = hz(n);
    noise(v, 'lowpass', [2600, 300], 0.26, 1, { atk: 0.001 });
    tone(v, 'sine', [f * 1.5, f], 0.45, 0.6, { atk: 0.001 });
    tone(v, 'triangle', hz(n + 12), 0.36, 0.22, { atk: 0.002, lp: [1800, 500] });
    tone(v, 'sine', hz(n + 19), 0.2, 0.07, { atk: 0.002 });
  },
  gloopSplat(v) {
    const f = hz(choose(v, SHOT_NOTES) - 24);
    noise(v, 'lowpass', [1400, 220], 0.24, 1.5, { atk: 0.001, q: 8 });
    noise(v, 'bandpass', 1600, 0.03, 0.8, { atk: 0.001, q: 1.5 });
    tone(v, 'sine', [f * 1.5, f], 0.34, 0.6, { atk: 0.001 });
    for (let i = 0; i < 3; i++) {
      const b = 300 + v.rand() * 250;
      tone(v, 'sine', [b, b * 2.2], 0.06, 0.2, { at: 0.1 + i * 0.07 + v.rand() * 0.02, atk: 0.002 });
    }
  },
  shootEmber(v) {
    const f = hz(choose(v, SHOT_NOTES)), d = 0.18 + v.rand() * 0.04;
    noise(v, 'lowpass', [350, 1800 + v.rand() * 400, 450], d, 0.4, { atk: 0.004, hold: 0.02, q: 3 });
    tone(v, 'triangle', [f * 0.94, f], d * 0.8, 0.04, { verb: true, atk: 0.004, lp: 1500 });
  },
  boulder(v) {
    const f = hz(choose(v, SHOT_NOTES) - 24), d = 0.5 + v.rand() * 0.1;
    tone(v, 'sawtooth', f, d, 0.2, { verb: true, atk: 0.002, vib: [5 + v.rand() * 2, 0.012], lp: [1100 + v.rand() * 300, 500, f * 1.2] });
    tone(v, 'sine', f / 2, d * 0.8, 0.3, { verb: true, atk: 0.002 });
    noise(v, 'lowpass', [500, 100], 0.3, 0.4, { atk: 0.002 });
  },
  pop(v) {
    noise(v, 'lowpass', [2400, 300], 0.14, 0.38);
    noise(v, 'bandpass', [1000, 450], 0.11, 0.4, { at: 0.03, q: 2.5 });
    tone(v, 'sine', [340, 90], 0.1, 0.28);
  },
  splash(v) {
    const f = 240 + v.rand() * 30;
    tone(v, 'sine', [f, f * 3, f * 3.2], 0.12, 0.34, { atk: 0.002 });
    noise(v, 'bandpass', [f * 2.5, f * 8], 0.09, 0.5, { atk: 0.002, q: 4 });
    noise(v, 'bandpass', [5000, 3500], 0.11, 0.16, { atk: 0.003, q: 0.9 });
  },
  clash(v) {
    tone(v, 'sine', [1500, 480], 0.05, 0.3, { atk: 0.001 });
    noise(v, 'bandpass', 1200, 0.006, 0.6, { atk: 0.001, q: 2 });
  },
  hitTree(v) {
    tone(v, 'triangle', [300, 270], 0.08, 0.36, { atk: 0.001, lp: 1400 });
    tone(v, 'sine', 660, 0.035, 0.1, { atk: 0.001 });
    noise(v, 'bandpass', 900 * (0.95 + v.rand() * 0.1), 0.05, 0.5, { atk: 0.001, q: 3 });
  },
  hitRock(v) {
    noise(v, 'bandpass', 2400 * (0.95 + v.rand() * 0.1), 0.045, 1.2, { atk: 0.001, q: 4 });
    tone(v, 'triangle', [1250, 1050], 0.035, 0.2, { atk: 0.001, lp: 3000 });
    tone(v, 'sine', 210, 0.06, 0.26, { atk: 0.001 });
    noise(v, 'bandpass', 700, 0.04, 0.8, { atk: 0.001, q: 4 });
  },
  hitCrystal(v) {
    noise(v, 'bandpass', 4000, 0.012, 0.5, { atk: 0.001, q: 2 });
    tone(v, 'sine', 2093, 0.22, 0.2, { atk: 0.001 });
    tone(v, 'sine', 3136, 0.12, 0.07, { atk: 0.001 });
    tone(v, 'sine', 5274, 0.05, 0.025, { atk: 0.001 });
  },
  hit(v) {
    noise(v, 'lowpass', [2600, 900], 0.07, 0.6, { atk: 0.001 });
    noise(v, 'bandpass', 1100 * (0.95 + v.rand() * 0.1), 0.04, 0.8, { atk: 0.001, q: 1.2 });
    tone(v, 'sine', [230, 190], 0.08, 0.24, { atk: 0.001 });
  },
  breakTree(v) {
    noise(v, 'lowpass', [2000, 400], 0.24, 1.1, { atk: 0.001 });
    tone(v, 'triangle', 220, 0.26, 0.45, { atk: 0.001, lp: 700 });
    noise(v, 'bandpass', 600, 0.2, 2.5, { atk: 0.001, q: 5 });
    for (let i = 0; i < 4; i++) {
      noise(v, 'bandpass', 1200 + v.rand() * 1000, 0.03, 0.4, { at: v.rand() * 0.05, atk: 0.002, q: 2 });
    }
  },
  breakRock(v) {
    noise(v, 'bandpass', [2800, 1500], 0.035, 0.8, { atk: 0.001, q: 1.8 });
    tone(v, 'sine', [150, 50], 0.2, 0.5, { atk: 0.001 });
    noise(v, 'lowpass', [2400, 250], 0.22, 0.4, { atk: 0.001 });
    for (let i = 0; i < 10; i++) {
      noise(v, 'bandpass', 700 + v.rand() * 2000, 0.03 + v.rand() * 0.04, 0.5 * (1 - i / 13), { at: 0.01 + i * 0.012 + v.rand() * 0.015, atk: 0.001, q: 5 });
    }
    noise(v, 'bandpass', [1200, 600], 0.25, 0.1, { atk: 0.001, q: 0.8 });
  },
  breakCrystal(v) {
    sample(v, 'break-crystal');
  },
  breakPod(v) {
    for (let i = 0; i < 4; i++) {
      noise(v, 'bandpass', [3000 + v.rand() * 1500, 5200], 0.1, 0.55 - i * 0.1, { at: i * 0.07, atk: 0.025, q: 1.2 });
    }
    noise(v, 'lowpass', 500, 0.08, 0.25);
  },
  luckyBreak(v) {
    noise(v, 'bandpass', 3000, 0.015, 0.8, { atk: 0.001, q: 3 });
    tone(v, 'triangle', hz(88), 0.12, 0.2, { atk: 0.001, lp: 4000 });
    tone(v, 'triangle', hz(93), 0.5, 0.22, { at: 0.08, atk: 0.001, lp: 4500 });
    tone(v, 'sine', hz(105), 0.25, 0.04, { at: 0.08, atk: 0.001 });
    sparkles(v, 4, 0.15, 0.3, 0.04);
  },
  boomPod(v) {
    tone(v, 'triangle', [900, 100], 0.06, 0.3);
    tone(v, 'sine', [165, 32], 0.6, 0.7);
    tone(v, 'sawtooth', [90, 30], 0.5, 0.3, { lp: [800, 80] });
    tone(v, 'sine', [230, 110], 0.42, 0.12, { at: 0.08, vib: [14, 0.2] });
    noise(v, 'lowpass', [4200, 120], 0.55, 0.6);
  },
  knockedOut(v) {
    noise(v, 'bandpass', [1800, 800], 0.05, 0.4, { atk: 0.001, q: 1.5 });
    [76, 72, 69, 64, 57].forEach((m, i) => tone(v, 'triangle', hz(m), i === 4 ? 0.4 : 0.2, 0.2, { at: i * 0.09, atk: 0.002, lp: [3000, 900] }));
    tone(v, 'sine', hz(45), 0.4, 0.2, { at: 0.36, atk: 0.003 });
  },
  respawn(v) {
    tone(v, 'sine', [hz(57), hz(81)], 0.2, 0.33, { atk: 0.003, lp: [800, 4000] });
    [69, 72, 76, 81].forEach((m, i) => tone(v, 'triangle', hz(m), i === 3 ? 0.35 : 0.18, 0.3, { at: 0.04 + i * 0.05, atk: 0.002, lp: 4000 }));
    sparkles(v, 4, 0.2, 0.2, 0.04);
  },
  xp(v) {
    const f = hz(choose(v, [84, 86, 88, 91, 93]));
    tone(v, 'sine', f, 0.09, 0.17, { atk: 0.001 });
    tone(v, 'sine', f * 4, 0.02, 0.025, { atk: 0.001 });
  },
  levelUp(v) {
    [57, 60, 64, 67, 69, 72, 76, 79, 81, 84, 88].forEach((m, i) => {
      const f = hz(m);
      tone(v, 'sawtooth', f, 0.22, 0.08, { at: i * 0.03, atk: 0.001, lp: [3500, f * 1.3] });
      tone(v, 'sine', f, 0.2, 0.08, { at: i * 0.03, atk: 0.001 });
    });
    sparkles(v, 6, 0.3, 0.3, 0.05);
  },
  cardOffer(v) {
    noise(v, 'bandpass', [800, 3600], 0.12, 0.35, { atk: 0.03, q: 1.5 });
    seq(v, 'triangle', [79, 84], 0.09, 0.24, 0.2, 0.08);
    seq(v, 'sine', [91, 96], 0.09, 0.2, 0.06, 0.08);
  },
  cardPick(v) {
    tone(v, 'sine', [300, 620], 0.05, 0.2);
    seq(v, 'triangle', [88, 93], 0.07, 0.22, 0.22);
    tone(v, 'sine', hz(105), 0.18, 0.06, { at: 0.07 });
  },
  evolveOffer(v) {
    [67, 72, 76, 79].forEach((m, i) => tone(v, 'triangle', hz(m), 0.4, 0.098, { at: i * 0.07, atk: 0.001, lp: [4000, 1200] }));
    for (const m of [55, 60, 64]) tone(v, 'sawtooth', hz(m), 0.65, 0.026, { atk: 0.004, hold: 0.25, lp: [300, 1800, 900] });
    tone(v, 'sine', hz(43), 0.6, 0.117, { atk: 0.004, hold: 0.25 });
  },
  evolve(v) {
    for (const [m, d] of [[57, -7], [64, 6], [69, -4], [72, 7], [76, 0]]) tone(v, 'sawtooth', hz(m), 0.9, 0.05, { atk: 0.004, hold: 0.3, det: d, lp: [600, 3000, 900] });
    tone(v, 'sine', hz(45), 0.9, 0.3, { atk: 0.004, hold: 0.3 });
    [88, 93, 96, 100].forEach((m, i) => tone(v, 'sine', hz(m), 0.3, 0.04, { at: 0.15 + i * 0.07, atk: 0.002 }));
  },
  jump(v) {
    tone(v, 'sine', [270, 640], 0.14, 0.26, { atk: 0.008 });
    tone(v, 'triangle', [540, 1280], 0.1, 0.06);
  },
  land(v) {
    tone(v, 'sine', [165, 70], 0.09, 0.36);
    noise(v, 'lowpass', 650, 0.05, 0.3);
  },
  stompCrash(v) {
    thump(v, 0, 0.6, 120, 0.34);
    noise(v, 'bandpass', [6500, 4500], 0.9, 0.16, { atk: 0.002, q: 0.7, verb: true });
    noise(v, 'highpass', 8000, 0.5, 0.06, { verb: true });
  },
  stomp(v) {
    const f = hz(choose(v, [33, 36, 38, 40, 43]));
    tone(v, 'sine', [f * 1.9, f * 1.05, f, f * 0.96], 0.48, 0.62, { atk: 0.001 });
    tone(v, 'triangle', [f * 3.8, f * 2], 0.12, 0.14, { atk: 0.001, lp: 1400 });
    noise(v, 'lowpass', [1800, 200], 0.2, 0.55, { atk: 0.001 });
    rubble(v, 5, 0.005, 0.025, 600, 0.3);
  },
  lavaStep(v) {
    thump(v, 0, 0.6, 92, 0.32);
    noise(v, 'lowpass', [1100, 160], 0.2, 0.4, { atk: 0.001 });
    noise(v, 'bandpass', [5200, 3600], 0.22, 0.07, { atk: 0.002, q: 0.9 });
    rubble(v, 3, 0.01, 0.03, 520, 0.18);
  },
  lavaStomp(v) {
    const f = hz(choose(v, [33, 36, 38, 40, 43]));
    tone(v, 'sine', [f * 2, f * 1.02, f, f * 0.95], 0.6, 0.66, { atk: 0.001 });
    tone(v, 'sawtooth', [f * 2, f], 0.32, 0.11, { atk: 0.001, lp: [1300, 200] });
    noise(v, 'lowpass', [2400, 170], 0.34, 0.6, { atk: 0.001 });
    noise(v, 'bandpass', [4200, 2600], 0.45, 0.1, { atk: 0.003, q: 0.8 });
    rubble(v, 6, 0.01, 0.03, 700, 0.3);
  },
  swimEnter(v) {
    sample(v, 'swim-enter');
  },
  dive(v) {
    tone(v, 'sine', [540, 130], 0.28, 0.26);
    noise(v, 'lowpass', [2600, 300], 0.3, 0.3);
    bubbles(v, 3, 0.14, 0.08);
  },
  surface(v) {
    noise(v, 'lowpass', [300, 700, 3500], 0.26, 0.6, { atk: 0.003, hold: 0.06, q: 2.5 });
    tone(v, 'sine', [160, 260, 520], 0.2, 0.14, { atk: 0.003, vib: [12, 0.08] });
    noise(v, 'bandpass', [3000, 4200], 0.1, 0.12, { at: 0.12, atk: 0.003, q: 1 });
  },
  geyser(v) {
    noise(v, 'bandpass', [400, 2600, 900], 0.75, 0.6, { atk: 0.004, hold: 0.2, q: 1.3 });
    tone(v, 'sine', [70, 115, 60], 0.7, 0.3, { atk: 0.004, hold: 0.2, vib: [18, 0.25] });
  },
  warpIn(v) {
    [93, 88, 86, 84, 81, 79, 76, 74, 72, 69].forEach((m, i) => {
      tone(v, 'triangle', hz(m), 0.12, 0.13 - i * 0.006, { at: i * 0.032, atk: 0.002 });
    });
    tone(v, 'sine', [hz(69), hz(45)], 0.4, 0.14, { atk: 0.003, hold: 0.1 });
    noise(v, 'lowpass', [3000, 300], 0.36, 0.14, { atk: 0.002 });
  },
  warpOut(v) {
    tone(v, 'sine', [hz(45), hz(69)], 0.22, 0.4, { atk: 0.002, hold: 0.05 });
    [69, 72, 74, 76, 79, 81, 84, 88].forEach((m, i) => {
      tone(v, 'triangle', hz(m), 0.1, 0.18 + i * 0.01, { at: 0.01 + i * 0.03, atk: 0.002 });
    });
    tone(v, 'sine', hz(93), 0.2, 0.1, { at: 0.25, atk: 0.002 });
  },
  blobSquish(v) {
    tone(v, 'sine', [310, 150], 0.16, 0.3, { vib: [28, 0.35] });
    tone(v, 'sine', [190, 340], 0.08, 0.16, { at: 0.07 });
    noise(v, 'lowpass', [1400, 350], 0.12, 0.26);
  },
  spitterSpit(v) {
    tone(v, 'sine', [1100, 280], 0.07, 0.32, { atk: 0.001 });
    tone(v, 'triangle', [1650, 420], 0.05, 0.07, { atk: 0.001, lp: 2200 });
    noise(v, 'lowpass', 1800, 0.01, 0.2, { atk: 0.001 });
  },
  bossShot(v) {
    const f = hz(choose(v, SHOT_NOTES) - 24);
    tone(v, 'sawtooth', f, 0.26, 0.1, { atk: 0.002, det: -14, vib: [7, 0.01], lp: [1600, 250] });
    tone(v, 'sawtooth', f, 0.26, 0.1, { atk: 0.002, det: 14, lp: [1600, 250] });
    tone(v, 'sine', f / 2, 0.28, 0.18, { atk: 0.003 });
    noise(v, 'lowpass', 2000, 0.015, 0.25, { atk: 0.001 });
  },
  popperFuse(v) {
    noise(v, 'bandpass', [350, 1600], 0.4, 0.17, { atk: 0.002, hold: 0.25, q: 2 });
    tone(v, 'sine', [110, 220], 0.4, 0.06, { atk: 0.002, hold: 0.25, vib: [24, 0.1] });
    for (let i = 0; i < 14; i++) {
      const x = i / 14;
      noise(v, 'bandpass', (700 + x * 1600) * (0.8 + v.rand() * 0.4), 0.02, 0.35 + x * 0.35, { at: 0.36 * (1 - (1 - x) ** 1.8), atk: 0.001, q: 6 });
    }
  },
  zap(v) {
    const f = hz(choose(v, SHOT_NOTES));
    tone(v, 'sawtooth', f, 0.18, 0.13, { atk: 0.001, det: -10, vib: [75, 0.015], lp: [3200, 500] });
    tone(v, 'sawtooth', f * 2, 0.15, 0.08, { atk: 0.001, det: 10, vib: [75, 0.015], lp: [3200, 700] });
    tone(v, 'sine', f / 2, 0.16, 0.24, { atk: 0.001 });
    for (let i = 0; i < 3; i++) noise(v, 'bandpass', 1500 + v.rand() * 1000, 0.012, 0.6, { at: i * 0.03 + v.rand() * 0.01, atk: 0.001, q: 6 });
  },
  raise(v) {
    const notes = choose(v, RAISE_CHORDS);
    tone(v, 'triangle', [hz(notes[0] - 12), hz(notes[0])], 0.32, 0.18, { atk: 0.002, vib: [9, 0.04], verb: true });
    seq(v, 'sine', notes, 0.05, 0.24, 0.13);
    for (const [i, m] of notes.entries()) tone(v, 'triangle', hz(m + 12), 0.16, 0.04, { at: i * 0.05, det: 9, vib: [6, 0.02] });
    noise(v, 'bandpass', [600, 4200], 0.34, 0.12, { atk: 0.002, q: 2.5, verb: true });
  },
  lavaRoar(v) {
    const f = hz(choose(v, [40, 43, 45]));
    tone(v, 'sawtooth', [f * 0.85, f * 1.12, f], 0.42, 0.2, { atk: 0.004, hold: 0.12, vib: [15, 0.08], lp: [500, 1500, 380] });
    tone(v, 'square', [f * 0.42, f * 0.56, f / 2], 0.42, 0.08, { atk: 0.004, hold: 0.12, det: 12, lp: 700 });
    noise(v, 'bandpass', [320, 950, 420], 0.4, 0.3, { atk: 0.004, hold: 0.1, q: 2 });
  },
  critterDie(v) {
    noise(v, 'bandpass', 1200, 0.012, 0.9, { atk: 0.001, q: 1.5 });
    tone(v, 'sine', [1400, 1700, 650], 0.08, 0.18, { atk: 0.001, vib: [35, 0.05] });
    noise(v, 'bandpass', [1100, 420], 0.17, 0.8, { atk: 0.002, q: 1.4 });
    rubble(v, 3, 0.03, 0.03, 1000, 0.25);
  },
  goldenChime(v) {
    [88, 93, 96, 100].forEach((m, i) => {
      tone(v, 'sine', hz(m), 0.5, 0.12, { at: i * 0.08, atk: 0.002 });
      tone(v, 'sine', hz(m) * 2.76, 0.1, 0.012, { at: i * 0.08, atk: 0.001 });
    });
    tone(v, 'sine', hz(76), 0.55, 0.08, { atk: 0.002, hold: 0.1 });
  },
  meteorWarn(v) {
    for (let i = 0; i < 3; i++) {
      tone(v, 'square', [622, 932], 0.2, 0.1, { at: i * 0.26, atk: 0.02, hold: 0.1, lp: [1800, 2600] });
      tone(v, 'sine', [311, 466], 0.2, 0.14, { at: i * 0.26, hold: 0.1 });
    }
  },
  meteorImpact(v) {
    const f = hz(choose(v, [57, 60, 62, 64, 67, 69]));
    thump(v, 0, 0.7, 145, 0.6);
    noise(v, 'bandpass', 1800, 0.04, 0.5, { atk: 0.001, q: 2 });
    noise(v, 'lowpass', [4000, 150], 0.45, 0.3, { atk: 0.001 });
    tone(v, 'triangle', f, 0.35, 0.18, { atk: 0.001, lp: [2000, 600] });
    rubble(v, 4, 0.14, 0.08, 1100, 0.4);
  },
  meteorFinale(v) {
    noise(v, 'bandpass', [2000, 600], 0.08, 1.2, { atk: 0.001, q: 1.2 });
    thump(v, 0, 0.75, 120, 0.8);
    tone(v, 'sine', [58, 30], 1.5, 0.5, { atk: 0.004, hold: 0.4, vib: [11, 0.2] });
    noise(v, 'bandpass', [700, 120], 1.4, 0.9, { atk: 0.003, hold: 0.3, q: 0.9 });
    rubble(v, 10, 0.2, 0.1, 1500, 0.5);
  },
  quakeRumble(v) {
    noise(v, 'bandpass', [1600, 500], 0.06, 0.7, { atk: 0.001, q: 1.4 });
    tone(v, 'sine', [hz(33), hz(33) * 0.85], 1.7, 0.55, { atk: 0.008, hold: 0.6, vib: [7, 0.12] });
    noise(v, 'lowpass', [300, 110], 1.7, 1, { atk: 0.008, hold: 0.7, q: 0.7 });
    noise(v, 'bandpass', [520, 160], 1.4, 0.35, { atk: 0.015, hold: 0.4, q: 1 });
    rubble(v, 10, 0.08, 0.13, 700, 0.35);
  },
  crackOpen(v) {
    noise(v, 'highpass', [3200, 1400], 0.03, 0.45, { atk: 0.001 });
    noise(v, 'bandpass', [1500, 450], 0.13, 0.6, { atk: 0.001, q: 2.5 });
    tone(v, 'sine', [115, 50], 0.18, 0.35, { atk: 0.002 });
    rubble(v, 4, 0.02, 0.035, 1600, 0.3);
  },
  lavaBurst(v) {
    const f = hz(choose(v, [45, 48, 50, 52, 55, 57]));
    noise(v, 'lowpass', [700, 3000, 450], 0.4, 0.7, { atk: 0.003 });
    noise(v, 'bandpass', 950, 0.05, 0.4, { atk: 0.001, q: 2 });
    thump(v, 0, 0.45, 120, 0.3);
    tone(v, 'sawtooth', [f * 2, f], 0.32, 0.15, { atk: 0.002, lp: [1800, 400] });
    tone(v, 'sine', [f, f * 0.5], 0.4, 0.3, { atk: 0.002 });
    bubbles(v, 3, 0.08, 0.06);
  },
  eclipseStart(v) {
    tone(v, 'sine', [311, 156], 1.5, 0.22, { atk: 0.4, hold: 0.4, det: -20 });
    tone(v, 'sine', [311, 156], 1.5, 0.22, { atk: 0.4, hold: 0.4, det: 25 });
    tone(v, 'triangle', [440, 220], 1.5, 0.08, { atk: 0.6, hold: 0.3, vib: [4, 0.02] });
    tone(v, 'sine', 55, 1.5, 0.3, { atk: 0.5, hold: 0.5 });
    noise(v, 'lowpass', [4000, 200], 1.4, 0.15, { atk: 0.3 });
  },
  swarmStart(v) {
    tone(v, 'sawtooth', [60, 170], 1, 0.3, { atk: 0.3, hold: 0.4, vib: [27, 0.25], lp: [300, 1400] });
    noise(v, 'bandpass', [400, 2400], 0.95, 0.4, { atk: 0.5, q: 3 });
    for (let i = 0; i < 9; i++) {
      tone(v, 'square', [700 + v.rand() * 900, 500 + v.rand() * 600], 0.05, 0.07, { at: 0.15 + i * 0.09 + v.rand() * 0.04, lp: 3000 });
    }
  },
  gravityStart(v) {
    tone(v, 'sine', [180, 760], 0.95, 0.24, { atk: 0.15, hold: 0.3, vib: [5, 0.04] });
    tone(v, 'triangle', [271, 1140], 0.95, 0.07, { atk: 0.2, hold: 0.3, vib: [5, 0.04] });
    seq(v, 'sine', [72, 76, 79, 84, 88, 91], 0.11, 0.3, 0.09, 0.25);
    noise(v, 'highpass', [1500, 7000], 0.9, 0.05, { atk: 0.5 });
  },
  bountyStart(v) {
    noise(v, 'bandpass', 1500, 0.015, 0.3, { atk: 0.001, q: 2 });
    brass(v, [57, 64], 0, 0.12, 0.1);
    brass(v, [57, 64], 0.14, 0.1, 0.1);
    brass(v, [57, 64, 69, 72], 0.28, 0.45, 0.09);
  },
  moonWake(v) {
    noise(v, 'bandpass', 800, 0.03, 0.6, { atk: 0.001, q: 2 });
    brass(v, [33, 40, 45, 52, 57], 0, 1.5, 0.16);
    brass(v, [60, 64], 0.35, 1.1, 0.06);
    tone(v, 'sine', hz(33), 1.6, 0.6, { atk: 0.005, hold: 0.8 });
  },
  lavaRise(v) {
    noise(v, 'bandpass', 600, 0.03, 0.6, { atk: 0.001, q: 2 });
    brass(v, [33, 40, 45], 0, 1.2, 0.14);
    tone(v, 'sine', hz(33), 1.3, 0.5, { atk: 0.005, hold: 0.5 });
    noise(v, 'lowpass', [300, 900, 200], 1.2, 0.5, { atk: 0.004, hold: 0.4 });
    bubbles(v, 5, 0.3, 0.08);
  },
  lavaFall(v) {
    noise(v, 'bandpass', 900, 0.04, 0.8, { atk: 0.001, q: 1.5 });
    thump(v, 0, 0.7, 100, 0.6);
    tone(v, 'sine', [70, 30], 0.8, 0.4, { atk: 0.003, hold: 0.2 });
    rubble(v, 10, 0.05, 0.06, 900, 0.45);
    noise(v, 'bandpass', [6000, 3000], 0.8, 0.08, { atk: 0.003, q: 0.8 });
    seq(v, 'triangle', [69, 72, 76, 81], 0.07, 0.35, 0.08, 0.3);
  },
  moonDown(v) {
    noise(v, 'bandpass', 900, 0.04, 0.8, { atk: 0.001, q: 1.5 });
    tone(v, 'sawtooth', [150, 120, 45], 0.9, 0.45, { atk: 0.003, hold: 0.4, vib: [9, 0.1], lp: [900, 500, 150] });
    tone(v, 'sine', [75, 60, 25], 0.9, 0.4, { atk: 0.003, hold: 0.4 });
    tone(v, 'sine', [hz(81), hz(57)], 0.85, 0.08, { atk: 0.003, hold: 0.5 });
    noise(v, 'bandpass', [1600, 300], 0.7, 1.2, { at: 0.85, atk: 0.001, hold: 0.05, q: 1 });
    noise(v, 'bandpass', [500, 90], 0.9, 0.9, { at: 0.87, atk: 0.002, hold: 0.2, q: 0.8 });
    thump(v, 0.85, 0.75, 110, 0.7);
    rubble(v, 6, 0.95, 0.08, 1300, 0.4);
    seq(v, 'triangle', [81, 84, 88, 93], 0.08, 0.4, 0.09, 1.05);
  },
  shipLand(v) {
    tone(v, 'sine', [1100, 900, 300], 0.85, 0.16, { atk: 0.003, hold: 0.5, vib: [8, 0.15] });
    tone(v, 'sine', [1650, 1350, 450], 0.85, 0.04, { atk: 0.003, hold: 0.5, vib: [8, 0.15] });
    tone(v, 'triangle', [110, 70], 0.85, 0.12, { atk: 0.003, hold: 0.5, lp: 500 });
  },
  shipBoard(v) {
    noise(v, 'bandpass', [600, 2200], 0.15, 0.4, { atk: 0.002, q: 1.5 });
    [69, 72, 76, 81].forEach((m, i) => tone(v, 'sawtooth', hz(m), 0.16, 0.08, { at: 0.08 + i * 0.07, atk: 0.001, lp: [2600, 900] }));
    tone(v, 'sine', [110, 220], 0.5, 0.2, { atk: 0.003, hold: 0.15 });
  },
  laser(v) {
    const f = hz(choose(v, SHOT_NOTES)), d = 0.13 + v.rand() * 0.03;
    tone(v, 'sine', [f * 4, f, f, f, f], d, 0.2, { atk: 0.001 });
    tone(v, 'triangle', [f * 2, f / 2, f / 2, f / 2], d * 0.6, 0.08, { atk: 0.001, lp: 1500 });
    noise(v, 'bandpass', 1800, 0.004, 0.15, { atk: 0.001, q: 2 });
  },
  laserHit(v) {
    const f = hz(choose(v, SHOT_NOTES));
    noise(v, 'lowpass', [2200, 400], 0.05, 0.5, { atk: 0.001, q: 1.5 });
    tone(v, 'sine', [f * 2, f, f / 2], 0.09, 0.18, { atk: 0.001 });
  },
  deathRay(v) {
    tone(v, 'sawtooth', [70, 260, 110], 3, 0.24, { atk: 0.2, hold: 2.4, vib: [34, 0.3], lp: [500, 2400, 700] });
    tone(v, 'sine', [1400, 2300, 1100], 3, 0.07, { atk: 0.2, hold: 2.4, vib: [11, 0.5] });
    noise(v, 'bandpass', [900, 2600, 800], 3, 0.3, { atk: 0.25, hold: 2.3, q: 2 });
  },
  rayGun(v) {
    tone(v, 'sine', [1900, 420], 0.2, 0.26, { vib: [42, 0.5] });
    tone(v, 'triangle', [2850, 630], 0.16, 0.07, { vib: [42, 0.5] });
  },
  moonRock(v) {
    noise(v, 'bandpass', 700, 0.03, 1, { atk: 0.001, q: 3 });
    tone(v, 'triangle', [240, 180], 0.06, 0.6, { atk: 0.001 });
    rubble(v, 3, 0.01, 0.02, 1100, 1);
    noise(v, 'bandpass', [600, 1800], 0.28, 2.4, { at: 0.03, atk: 0.02, q: 2 });
  },
  shipCrash(v) {
    sample(v, 'ship-crash');
  },
  dash(v) {
    noise(v, 'bandpass', [600, 1900, 800], 0.17, 1.7, { atk: 0.002, q: 2 });
    noise(v, 'bandpass', 1100, 0.01, 0.35, { atk: 0.001, q: 1.5 });
    for (let i = 0; i < 3; i++) tone(v, 'sine', hz(choose(v, SPARKLE_NOTES) - 12), 0.08, 0.035, { at: 0.03 + i * 0.03 + v.rand() * 0.01, atk: 0.001 });
  },
  grapple(v) {
    noise(v, 'bandpass', 2600, 0.03, 0.5, { q: 3 });
    tone(v, 'square', [900, 1400], 0.05, 0.08, { lp: 3000 });
    noise(v, 'bandpass', [500, 2600], 0.45, 0.7, { at: 0.06, atk: 0.12, q: 1.2 });
  },
  stasis(v) {
    tone(v, 'sine', hz(57), 0.8, 0.11, { atk: 0.004, hold: 0.2, vib: [3, 0.01] });
    tone(v, 'sine', hz(64), 0.7, 0.07, { atk: 0.004, hold: 0.15, vib: [2, 0.01] });
    noise(v, 'lowpass', [1600, 300], 0.5, 0.2, { atk: 0.003 });
  },
  reflect(v) {
    [76, 81, 84, 88, 93].forEach((m, i) => {
      tone(v, 'triangle', hz(m), 0.14, 0.13, { at: i * 0.022, atk: 0.001, det: (i % 2 ? 7 : -7), lp: 4500 });
      tone(v, 'sine', hz(m + 12), 0.06, 0.025, { at: i * 0.022, atk: 0.001 });
    });
    noise(v, 'bandpass', [1500, 3500], 0.12, 0.12, { atk: 0.002, q: 3 });
  },
  plantTurret(v) {
    noise(v, 'bandpass', 1200, 0.03, 0.6, { q: 2 });
    tone(v, 'sine', [185, 90], 0.08, 0.36);
    tone(v, 'square', [300, 640], 0.12, 0.08, { at: 0.09, atk: 0.02, hold: 0.06, lp: 2000 });
    noise(v, 'bandpass', 3000, 0.02, 0.5, { at: 0.22, q: 3 });
    tone(v, 'triangle', 880, 0.06, 0.14, { at: 0.22 });
  },
  uiDeny(v) {
    for (const at of [0, 0.09]) {
      noise(v, 'bandpass', 500, 0.03, 0.35, { at, atk: 0.001, q: 3 });
      tone(v, 'triangle', [230, 200], 0.1, 0.25, { at, atk: 0.001, hold: 0.03 });
    }
  },
  potatoTick(v) {
    const n = choose(v, [76, 81]);
    tone(v, 'triangle', hz(n), 0.04, 0.26, { atk: 0.001, lp: 2400 });
    noise(v, 'bandpass', 1800, 0.008, 0.35, { atk: 0.001, q: 3 });
  },
  potatoToss(v) {
    tone(v, 'sine', [hz(69), hz(81), hz(72)], 0.3, 0.08, { atk: 0.003, hold: 0.1, vib: [6, 0.015] });
    noise(v, 'bandpass', [800, 1600, 800], 0.28, 0.3, { atk: 0.003, q: 1.5 });
  },
  potatoBlast(v) {
    sample(v, 'potato-blast');
  },
  countdownTick(v) {
    tone(v, 'sine', hz(81), 0.11, 0.22, { atk: 0.001 });
    tone(v, 'sine', hz(81) * 3, 0.025, 0.05, { atk: 0.001 });
  },
  joinGame(v) {
    [69, 72, 76, 81].forEach((m, i) => tone(v, 'sawtooth', hz(m), 0.25, 0.08, { at: i * 0.06, atk: 0.001, lp: [2400, hz(m) * 1.2] }));
    [57, 64].forEach((m, i) => tone(v, 'sine', hz(m), 0.3, 0.12, { at: i * 0.12, atk: 0.001 }));
    tone(v, 'sine', hz(93), 0.2, 0.04, { at: 0.22, atk: 0.002 });
  },
};

// dB per effect so effects in the same group sound equally loud (measured in tools: loudest 100 ms, K-weighted).
const LEVEL_DB = {
  // Shots
  shoot: 4.8, shootHeavy: -2.1, shootLob: 2.0, shootEmber: 6.9, boulder: -7.0, laser: 2.3, rayGun: -2.8, moonRock: -5.3,
  bossShot: -1.4, spitterSpit: 2.5,
  // Hits
  hit: 0.0, hitTree: 1.7, hitRock: 0.8, hitCrystal: -2.4, clash: 1.8, pop: -0.8, laserHit: 4.2,
  // Breaks
  breakTree: -1.3, breakRock: -0.7, breakCrystal: 0.7, breakPod: 2.6, crackOpen: 1.6,
  // Blasts and landings
  shellLand: 0.4, gloopSplat: 0.6, boomPod: -1.7, meteorImpact: -1.1, stomp: 0.9, stompCrash: 2.0, potatoBlast: 5.3,
  shipCrash: 5.2, lavaBurst: 3.1, lavaStep: 2.4, lavaStomp: -1.0,
  // Movement and water
  jump: 2.4, land: 1.5, dash: 4.7, grapple: 2.1, swimEnter: 1.9, dive: -0.6, surface: 1.0, splash: 1.4, warpIn: -2.6,
  warpOut: -9.1, geyser: -9.7,
  // Critters
  blobSquish: 0.0, critterDie: 2.0, popperFuse: 4.3, zap: 1.8, raise: 0.5, lavaRoar: -4.8,
  // Rewards and UI
  xp: 5.5, luckyBreak: -3.8, goldenChime: -2.9, cardOffer: 0.0, cardPick: -2.9, uiDeny: -3.7, countdownTick: 3.3,
  potatoTick: 7.5, potatoToss: 0.8, joinGame: 2.7, plantTurret: -0.2,
  // Player moments
  levelUp: 2.4, evolveOffer: -0.6, evolve: -7.8, knockedOut: 0.0, respawn: -1.7, stasis: 0.0, reflect: 4.0,
  // Events
  meteorWarn: 1.9, meteorFinale: -10.5, eclipseStart: -7.2, swarmStart: 0.0, gravityStart: -0.9, bountyStart: 4.3,
  moonWake: -11.3, moonDown: -8.5, shipLand: 1.0, shipBoard: 0.8, deathRay: 0.2, quakeRumble: -9.5, lavaRise: -9.8, lavaFall: -8.7,
};

for (const name in FX) if (!(name in LEVEL_DB)) throw new Error(`audio: ${name} has no LEVEL_DB entry`);

const BIG = new Set([
  'luckyBreak', 'boomPod', 'knockedOut', 'respawn', 'levelUp', 'cardOffer', 'evolveOffer', 'evolve', 'meteorWarn',
  'meteorImpact', 'meteorFinale', 'eclipseStart', 'swarmStart', 'gravityStart', 'bountyStart', 'moonWake', 'moonDown',
  'shipLand', 'shipBoard', 'deathRay', 'shipCrash', 'joinGame', 'potatoBlast', 'quakeRumble', 'lavaBurst', 'lavaRise', 'lavaFall', 'lavaStomp',
]);

const TUNED = new Set([
  'shoot', 'shootHeavy', 'shootLob', 'shootEmber', 'boulder', 'luckyBreak', 'xp', 'respawn', 'levelUp', 'cardOffer',
  'cardPick', 'evolveOffer', 'evolve', 'raise', 'goldenChime', 'meteorWarn', 'gravityStart', 'bountyStart',
  'shipBoard', 'countdownTick', 'joinGame', 'potatoTick', 'knockedOut', 'warpIn', 'warpOut', 'meteorImpact',
  'moonWake', 'stasis', 'potatoToss', 'shellLand', 'gloopSplat', 'stomp', 'bossShot', 'zap', 'laser', 'laserHit',
  'reflect', 'lavaBurst', 'lavaStomp', 'lavaRoar', 'lavaRise',
]);

const mono = (type, [attack, decay, sustain, release], [baseFrequency, octaves], osc = {}) => ({
  oscillator: { type, ...osc },
  envelope: { attack, decay, sustain, release },
  filterEnvelope: { attack, decay, sustain, release, baseFrequency, octaves },
});

const LEAD = {
  keys: [mono('triangle', [0.004, 0.9, 0, 0.3], [500, 1.9]), 0.3],
  bite: [mono('sawtooth', [0.004, 0.24, 0, 0.1], [600, 2.4]), 0.3],
  chip: [mono('square', [0.004, 0.18, 0, 0.1], [900, 1.5]), 0.3],
  growl: [mono('fatsawtooth', [0.04, 0.3, 0.7, 0.3], [700, 1.3], { spread: 18 }), 0],
  glass: [mono('fatsine', [0.09, 2.4, 0, 0.5], [5000, 0], { spread: 40 }), 0.3],
};

const thud = (note, octaves, pitchDecay, decay) => (keep, out) => {
  const s = keep(new Tone.MembraneSynth({ octaves, pitchDecay, envelope: { attack: 0.001, decay, sustain: 0 } })).connect(out);
  return (time, vel) => s.triggerAttackRelease(note, decay, time, vel);
};

const hiss = (type, frequency, attack, decay, gain) => (keep, out) => {
  const f = keep(new Tone.Filter(frequency, type)).connect(out);
  const s = keep(new Tone.NoiseSynth({ envelope: { attack, decay, sustain: 0 }, volume: Tone.gainToDb(gain) })).connect(f);
  return (time, vel) => s.triggerAttackRelease(decay, time, vel);
};

const DRUM = {
  kick: thud(46, 1.7, 0.05, 0.2),
  stomp: thud(30, 2, 0.15, 0.55),
  snare: hiss('bandpass', 1900, 0.001, 0.12, 1.6),
  hat: hiss('highpass', 7500, 0.001, 0.035, 1),
  shaker: hiss('bandpass', 5200, 0.02, 0.07, 2),
};

const MAJ = [0, 4, 7], MIN = [0, 3, 7], MAJ7 = [0, 4, 7, 11], MIN7 = [0, 3, 7, 10];
const MINMAJ7 = [0, 3, 7, 11], DIM7 = [0, 3, 6, 9];
const MINOR_PENTA = [0, 3, 5, 7, 10], DARK_PENTA = [0, 1, 3, 7, 8];
const BASS_STEP = { x: 0, f: 7, o: 12 };

const MOODS = {
  menu: {
    bpm: 72, swing: 0, key: 57, bars: 2, gain: 0.33,
    chords: [[0, MIN7], [-4, MAJ7], [5, MIN7], [-5, MIN7]],
    pad: { wave: 'triangle', vol: 0.6, atk: 1.2, rel: 2, det: 6, lp: [800, 0] },
    lead: {
      mode: 'arp', patch: 'keys', oct: 0, span: 2, rise: 0, vol: 0.26,
      rhythms: ['x.......x.....x.', 'x.....x.....x...', '....x.......x.x.', 'x...........x...'],
      shapes: [[1], [2, -1], [-1]],
    },
    bass: { pattern: 'x.......x.......', wave: 'triangle', vol: 0.16, len: 7, lp: [300, 0] },
    drums: [['kick', 'x...............', 0.18]],
  },
  day: {
    bpm: 132, swing: 0, key: 57, scale: MINOR_PENTA, bars: 1, gain: 0.39,
    chords: [[0, MIN], [3, MAJ], [-2, MAJ], [5, MAJ]],
    pad: { wave: 'sawtooth', vol: 0.2, atk: 0.05, rel: 0.4, det: 9, lp: [800, 0] },
    lead: {
      mode: 'tune', patch: 'bite', oct: 12, vol: 0.26,
      rhythms: ['x.xx..x.x.xx..x.', 'x..x..x.x..x.xx.', 'xx.x..x.x.x..x..', 'x.x..xx.x..x.x..'],
    },
    bass: { pattern: 'x.x.x.xox.x.x.fo', wave: 'sawtooth', vol: 0.26, len: 1.7, lp: [240, 1.7] },
    drums: [
      ['kick', 'x...x..xx...x...', 0.5],
      ['snare', '....x.......x...', 0.22],
      ['hat', 'x.x.x.x.x.x.x.x.', 0.1, 0.2],
    ],
    fill: 'snare',
  },
  night: {
    bpm: 116, swing: 0, key: 57, scale: MINOR_PENTA, bars: 1, gain: 0.49,
    chords: [[0, MIN7], [0, MIN7], [-4, MAJ7], [-5, MIN7]],
    pad: { wave: 'sawtooth', vol: 0.2, atk: 0.3, rel: 0.8, det: 12, lp: [450, 0] },
    lead: {
      mode: 'tune', patch: 'bite', oct: 0, vol: 0.2,
      rhythms: ['x.....x...x.....', 'x..x........x...', '..x.....x..x....', 'x.......x.x.....'],
    },
    bass: { pattern: 'x.x.x...x.x...xo', wave: 'sawtooth', vol: 0.26, len: 1.7, lp: [180, 1.7] },
    drums: [
      ['kick', 'x.......x..x....', 0.45],
      ['snare', '............x...', 0.14],
      ['hat', '..x...x...x...x.', 0.08, 0.12],
    ],
    crickets: 0.35,
  },
  danger: {
    bpm: 160, swing: 0, key: 62, bars: 1, gain: 0.35,
    chords: [[0, MIN], [0, MIN], [-4, MAJ], [-2, MAJ]],
    pad: { wave: 'sawtooth', vol: 0.22, atk: 0.05, rel: 0.3, det: 10, lp: [700, 0] },
    lead: {
      mode: 'arp', patch: 'chip', oct: 0, span: 2, rise: 0, vol: 0.26,
      rhythms: ['x.xx.xx.x.xx.xx.', 'xx.xx.x.xx.xx.x.', 'x.x.xx.xx.x.xxx.'],
      shapes: [[1], [2, -1], [-1], [1, 1, -2]],
    },
    bass: { pattern: 'x.x.x.x.x.x.x.xo', wave: 'sawtooth', vol: 0.26, len: 1.6, lp: [250, 1.8] },
    stabs: { pattern: '..x..x....x..x..', vol: 0.1 },
    drums: [
      ['kick', 'x...x...x...x.x.', 0.5],
      ['snare', '....x.......x..o', 0.25],
      ['hat', 'x.x.x.x.x.x.x.x.', 0.13, 0.4],
      ['shaker', 'xxxxxxxxxxxxxxxx', 0.04],
    ],
    fill: 'snare', riser: 0.1,
  },
  boss: {
    bpm: 92, swing: 0.22, key: 52, scale: DARK_PENTA, bars: 1, gain: 0.29,
    chords: [[0, MIN], [1, MAJ], [0, MIN], [-2, MIN]],
    pad: { wave: 'sawtooth', vol: 0.3, atk: 0.2, rel: 0.5, det: 12, lp: [500, 0] },
    lead: {
      mode: 'tune', patch: 'growl', oct: 12, vol: 0.26,
      rhythms: ['x.....x.....x...', 'x.......x...x.x.', 'x...x.......x...'],
    },
    bass: { pattern: 'x.....x.x.....xo', wave: 'sawtooth', vol: 0.4, len: 2.5, lp: [150, 1.7] },
    drums: [
      ['stomp', 'x.......x.......', 0.9],
      ['kick', '......x.......xx', 0.5],
      ['snare', '....x.......x...', 0.35],
      ['shaker', '..x...x...x...x.', 0.06],
    ],
    fill: 'kick',
  },
  eclipse: {
    bpm: 56, swing: 0, key: 61, bars: 2, gain: 0.175,
    chords: [[0, MINMAJ7], [6, MINMAJ7], [0, MINMAJ7], [3, DIM7]],
    pad: { wave: 'triangle', vol: 0.4, atk: 2, rel: 2.5, det: 28, lp: [800, 0] },
    lead: {
      mode: 'arp', patch: 'glass', oct: 12, span: 1, rise: 0, vol: 0.2,
      rhythms: ['x...........x...', '......x.........', 'x.......x.....x.', '..........x.....'],
      shapes: [[2, -1], [-1], [3, -2]],
    },
    drums: [['kick', 'x...............................', 0.3]],
    drone: 0.28, sparkle: 0.15,
  },
  ship: {
    bpm: 124, swing: 0, key: 62, bars: 1, gain: 0.345,
    chords: [[0, MAJ7], [2, MAJ], [4, MIN7], [7, MAJ]],
    pad: { wave: 'triangle', vol: 0.3, atk: 0.3, rel: 0.8, det: 9, lp: [700, 1.6] },
    lead: {
      mode: 'arp', patch: 'chip', oct: 0, span: 2, rise: 1, vol: 0.26,
      rhythms: ['x.x.x.x.x.x.x.x.', 'x.xxx.x.x.xxx.x.', 'x.x.x.xxx.x.x.xx'],
      shapes: [[1], [2, -1], [1, 1, 1, -2]],
    },
    bass: { pattern: 'x.......x.....o.', wave: 'triangle', vol: 0.22, len: 6, lp: [500, 0] },
    drums: [
      ['kick', 'x.......x.......', 0.45],
      ['hat', '..x...x...x...x.', 0.1, 0.1],
    ],
    riser: 0.12, sparkle: 0.4,
  },
};

function motif(m) {
  let d = rnd(5);
  return [...pick(m.lead.rhythms)].map((c) => (c === 'x' ? (d = clamp(d + pick([-2, -1, -1, 0, 1, 1, 2]), -1, 7)) : null));
}

function mutate(src) {
  const out = src.slice(), hits = out.flatMap((d, i) => (d === null ? [] : [i]));
  for (let n = 0; n < 2; n++) {
    const i = pick(hits);
    out[i] = clamp(out[i] + pick([-1, 1]), -1, 7);
  }
  return out;
}

function composer(m) {
  let theme = null;
  const degree = (d) => m.key + m.lead.oct + 12 * Math.floor(d / m.scale.length) + m.scale[mod(d, m.scale.length)];
  const tune = (bar) => {
    const phase = bar % 4;
    if (phase === 0) theme = !theme || Math.random() < 0.25 ? motif(m) : mutate(theme);
    const degs = (phase === 1 ? mutate(theme) : phase === 2 ? motif(m) : theme).slice();
    if (phase === 3) {
      const last = degs.findLastIndex((d) => d !== null), n = m.scale.length;
      degs[last] = Math.round(degs[last] / n) * n;
    }
    return degs.map((d) => (d === null ? null : degree(d)));
  };
  const climb = (bar, tones) => {
    const { span, rise, oct, shapes } = m.lead, shape = pick(shapes);
    const ladder = [...Array(span).keys()].flatMap((o) => tones.map((t) => t + oct + 12 * o)).concat(tones[0] + oct + 12 * span);
    let i = rise ? (bar % 4) * rise : rnd(ladder.length), n = 0;
    return [...pick(m.lead.rhythms)].map((c) => {
      if (c !== 'x') return null;
      const note = ladder[bounce(i, ladder.length)];
      i += Math.random() < 0.15 ? pick([-2, 2, 3]) : shape[n++ % shape.length];
      return note;
    });
  };
  return (bar, tones) => (m.lead.mode === 'tune' ? tune(bar) : climb(bar, tones));
}

function deck(m, dest) {
  const nodes = [], keep = (node) => (nodes.push(node), node), stepDur = 15 / m.bpm;
  const poly = (patch) => keep(new Tone.PolySynth(Tone.MonoSynth, patch));
  const out = keep(new Tone.Gain(0)).connect(dest);
  out.gain.rampTo(m.gain, FADE);
  const echo = keep(new Tone.FeedbackDelay({ delayTime: 3 * stepDur, feedback: 0.42 })).connect(out);
  const [leadPatch, wet] = LEAD[m.lead.patch];
  echo.wet.value = wet;
  const lead = poly(leadPatch).connect(echo);
  const p = m.pad, pad = poly(mono(`fat${p.wave}`, [p.atk, 0.01, 1, p.rel], p.lp, { spread: 2 * p.det })).connect(out);
  const bass = m.bass && poly(mono(m.bass.wave, [0.008, m.bass.len * stepDur, 0, 0.05], m.bass.lp)).connect(out);
  const stabs = m.stabs && poly(mono('sawtooth', [0.004, 0.14, 0, 0.05], [700, 1.9])).connect(out);
  const sparkle = m.sparkle && poly(mono('sine', [0.004, 0.5, 0, 0.1], [5000, 0])).connect(echo);
  const cricket = m.crickets && poly(mono('sine', [0.002, 0.03, 0, 0.01], [8000, 0])).connect(out);
  const drone = m.drone && poly(mono('fatsine', [1.5, 0.01, 1, 2.5], [2000, 0], { spread: 28 })).connect(out);
  const riseFilter = m.riser && keep(new Tone.Filter({ type: 'bandpass', Q: 2 })).connect(out);
  const riser = m.riser && keep(new Tone.NoiseSynth({ envelope: { attack: 14 * stepDur, decay: 2 * stepDur, sustain: 0 } })).connect(riseFilter);
  const kit = Object.fromEntries(m.drums.map(([name]) => [name, DRUM[name](keep, out)]));
  const compose = composer(m);
  let tones = [], line = [];

  function bar(n, time) {
    const span = m.bars * 16 * stepDur;
    const [root, intervals] = m.chords[Math.floor(n / m.bars) % m.chords.length];
    tones = intervals.map((i) => m.key + root + i);
    line = compose(n, tones);
    if (n % m.bars === 0) {
      pad.triggerAttackRelease(tones.map((t) => hz(fold(t, m.key - 5))), span, time, p.vol / tones.length);
      if (drone) drone.triggerAttackRelease([hz(fold(tones[0], 36)), hz(fold(tones[0], 36) + 7)], span, time, m.drone);
    }
    if (sparkle && Math.random() < m.sparkle) {
      const at = rnd(12) * stepDur, first = rnd(tones.length);
      for (let i = 0; i < 4; i++) sparkle.triggerAttackRelease(hz(tones[(first + i) % tones.length] + (i > 1 ? 36 : 24)), 0.5, time + at + i * stepDur * 0.5, 0.05);
    }
    if (cricket && Math.random() < m.crickets) {
      const at = rnd(14) * stepDur, f = 4100 + Math.random() * 500;
      for (let i = 0; i < 3; i++) cricket.triggerAttackRelease(f, 0.03, time + at + i * 0.05, 0.035);
    }
    if (riser && n % 4 === 3) {
      riseFilter.frequency.setValueAtTime(500, time);
      riseFilter.frequency.exponentialRampToValueAtTime(5000, time + 16 * stepDur);
      riser.triggerAttackRelease(16 * stepDur, time, m.riser);
    }
  }

  let step = 0;
  function play(time) {
    const k = step++, s = k % 16, n = (k - s) / 16;
    if (s === 0) bar(n, time);
    // After a main thread stall Tone replays every missed step at once; dropping late ones avoids a burst.
    if (time < ctx.currentTime) return;
    if (line[s] !== null) {
      let gap = 1;
      while (gap < 8 && line[s + gap] === null) gap++;
      lead.triggerAttackRelease(hz(line[s]), gap * stepDur, time, m.lead.vol);
    }
    const bassStep = bass && BASS_STEP[m.bass.pattern[s]];
    if (bassStep !== undefined) bass.triggerAttackRelease(hz(fold(tones[0], 36) + bassStep), m.bass.len * stepDur * 0.5, time, m.bass.vol);
    if (stabs && m.stabs.pattern[s] === 'x') stabs.triggerAttackRelease(tones.map((t) => hz(fold(t, m.key))), 0.14, time, m.stabs.vol);
    const fill = m.fill && n % 4 === 3 && s >= 12 && Math.random() < 0.6;
    for (const [name, pattern, vol, ghost = 0] of m.drums) {
      const c = pattern[k % pattern.length];
      const hit = c === 'x' ? vol : c === 'o' ? vol * 0.45 : Math.random() < ghost ? vol * 0.35 : 0;
      const vel = fill && name === m.fill ? Math.max(hit, 0.3) : hit;
      if (vel) kit[name](time, vel);
    }
  }

  function stop() {
    out.gain.rampTo(0, FADE);
    setTimeout(() => nodes.forEach((node) => node.dispose()), (FADE + 3) * 1000);
  }

  return { play, stop };
}

let ctx = null, kit = null, sfx = null, music = null, current = null, mood = 'menu', volume = 1, musicLevel = 1, paused = false, voices = [];

function startMusic() {
  const transport = getContext().transport, m = MOODS[mood];
  current?.stop();
  current = deck(m, music);
  transport.bpm.value = m.bpm;
  transport.swing = m.swing;
  kit.echoDelay.delayTime.setTargetAtTime(45 / m.bpm, ctx.currentTime, 0.2);
}

function loudness(v, t) {
  return (v.level * (v.end - t)) / (v.end - v.t);
}

function admit(level, t) {
  voices = voices.filter((v) => v.end > t);
  if (voices.length < MAX_VOICES) return true;
  const quietest = voices.reduce((a, v) => (loudness(v, t) < loudness(a, t) ? v : a));
  if (level < loudness(quietest, t)) return false;
  quietest.out.gain.setTargetAtTime(0, t, 0.006);
  for (const src of quietest.srcs) src.stop(t + 0.04);
  voices.splice(voices.indexOf(quietest), 1);
  return true;
}

function play(name, { volume = 1, ...opts }) {
  run(FX[name], BIG.has(name), TUNED.has(name), { volume: volume * 10 ** (LEVEL_DB[name] / 20), ...opts });
}

function run(fx, big, tuned, { volume = 1, pitch = 1 }) {
  const t = ctx.currentTime, level = volume * (big ? 4 : 1);
  if (volume < 0.002 || !admit(level, t)) return;
  const bus = ctx.createGain(), spread = tuned ? 0.006 : 0.05;
  bus.gain.value = volume;
  bus.connect(sfx);
  const v = voice(kit, bus, t, pitch * (1 + (kit.rand() * 2 - 1) * spread));
  v.level = level;
  fx(v);
  voices.push(v);
}

function applyPaused() {
  if (paused) ctx.suspend();
  else ctx.resume();
}

function start([classes, global]) {
  Tone = classes;
  ({ getContext, setContext } = global);
  setContext(ctx);
  const dest = getContext().destination;
  dest.chain(
    new Tone.Compressor({ threshold: -10, knee: 8, ratio: 8, attack: 0.003, release: 0.15 }),
    new Tone.Compressor({ threshold: -3, knee: 0, ratio: 20, attack: 0.003, release: 0.01 }),
    new Tone.WaveShaper((x) => (Math.abs(x) < 0.7 ? x : Math.sign(x) * (0.7 + 0.25 * Math.tanh((Math.abs(x) - 0.7) / 0.25)))),
  );
  dest.volume.value = Tone.gainToDb(volume);
  sfx = ctx.createGain();
  sfx.gain.value = SFX_GAIN;
  Tone.connect(sfx, dest);
  const rand = mulberry32(Date.now()), echo = echoSend(ctx, sfx);
  kit = { ctx, rand, buf: noiseBuffer(ctx, rand), echo: echo.input, echoDelay: echo.delay, verb: reverbSend(ctx, sfx, rand), samples: {} };
  for (const file of SAMPLES) {
    fetch(`/sounds/${file}.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buffer) => (kit.samples[file] = buffer));
  }
  music = new Tone.Gain(MUSIC_GAIN * musicLevel).connect(dest);
  startMusic();
  getContext().transport.scheduleRepeat((time) => current.play(time), '16n');
  getContext().transport.start();
}

// The building blocks of FX, and ways to hear a draft effect or a recording through the same mix (tools/sound-player).
export const synth = { hz, choose, tone, noise, seq, brass, sparkles, bubbles, rubble, pluck, thump, SHOT_NOTES, SPARKLE_NOTES };
export const effects = FX;
export const levels = LEVEL_DB;

export const preview = {
  fx(fx, { tuned = false, ...opts } = {}) {
    if (kit && !paused) run(fx, false, tuned, opts);
  },
  sample(buffer, { volume = 1 } = {}) {
    if (!kit || paused) return;
    const src = ctx.createBufferSource(), bus = ctx.createGain();
    src.buffer = buffer;
    bus.gain.value = volume;
    src.connect(bus).connect(sfx);
    src.start();
  },
};

export const audio = {
  unlock() {
    if (!ctx) {
      ctx = new AudioContext();
      // Tone's package entry creates an AudioContext on import, before the autoplay unlock, so its modules are imported directly.
      Promise.all([import('tone/build/esm/classes.js'), import('tone/build/esm/core/Global.js')]).then(start);
    }
    applyPaused();
  },
  setMusic(next) {
    if (!MOODS[next]) throw new Error(`audio: unknown music mood "${next}"`);
    if (next === mood) return;
    mood = next;
    if (kit) startMusic();
  },
  play(name, opts = {}) {
    if (!FX[name]) throw new Error(`audio: unknown effect "${name}"`);
    if (kit && !paused) play(name, opts);
  },
  setMusicVolume(level) {
    musicLevel = level;
    if (music) music.gain.rampTo(MUSIC_GAIN * level, 0.05);
  },
  setVolume(level) {
    volume = level;
    if (kit) getContext().destination.volume.rampTo(Tone.gainToDb(level), 0.02);
  },
  setPaused(value) {
    paused = value;
    if (ctx) applyPaused();
  },
  names: Object.keys(FX),
  moods: Object.keys(MOODS),
};
