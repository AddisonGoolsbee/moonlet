const MAX_VOICES = 24;
const LOOKAHEAD = 0.15;
const TICK_MS = 40;
const MUSIC_GAIN = 0.2;
const FADE_TIME_CONSTANT = 0.45;
// DynamicsCompressorNode adds this much makeup gain at these settings (measured); the trim cancels it.
const COMP_MAKEUP = 1.51;
const CLIP_RANGE = 2;
const CLIP_KNEE = 0.5;
const CLIP_CEILING = 0.95;

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const mod = (a, n) => ((a % n) + n) % n;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noiseBuffer(ctx, rand) {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;
  return buf;
}

function softClipCurve() {
  const n = 2049, curve = new Float32Array(n), span = CLIP_CEILING - CLIP_KNEE;
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * CLIP_RANGE, a = Math.abs(x);
    curve[i] = a <= CLIP_KNEE ? x : Math.sign(x) * (CLIP_KNEE + span * Math.tanh((a - CLIP_KNEE) / span));
  }
  return curve;
}

function masterChain(ctx) {
  const input = ctx.createGain(), comp = ctx.createDynamicsCompressor(), trim = ctx.createGain(), clip = ctx.createWaveShaper();
  comp.threshold.value = -10;
  comp.knee.value = 8;
  comp.ratio.value = 8;
  comp.attack.value = 0.003;
  comp.release.value = 0.15;
  trim.gain.value = 1 / COMP_MAKEUP / CLIP_RANGE;
  clip.curve = softClipCurve();
  input.connect(comp).connect(trim).connect(clip).connect(ctx.destination);
  return input;
}

function echoSend(ctx, dest) {
  const input = ctx.createGain(), delay = ctx.createDelay(1), feedback = ctx.createGain(), damp = ctx.createBiquadFilter();
  input.gain.value = 0.4;
  feedback.gain.value = 0.42;
  damp.type = 'lowpass';
  damp.frequency.value = 2400;
  input.connect(delay).connect(damp).connect(feedback).connect(delay);
  damp.connect(dest);
  return { input, delay };
}

function voice(kit, out, t, p) {
  return { ctx: kit.ctx, buf: kit.buf, rand: kit.rand, echo: kit.echo, out, t, p, end: t, srcs: [] };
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

function tone(v, type, f, dur, vol, { at = 0, atk = 0.004, hold = 0, det = 0, vib, lp, echo = false } = {}) {
  const t = v.t + at, osc = v.ctx.createOscillator(), amp = envelope(v.ctx, t, dur, vol, atk, hold);
  osc.type = type;
  osc.detune.value = det;
  sweep(osc.frequency, f, v.p, t, dur);
  if (vib) wobble(v, osc.frequency, vib, typeof f === 'number' ? f : f[0], t, dur);
  if (lp) osc.connect(lowpass(v.ctx, lp, t, dur)).connect(amp);
  else osc.connect(amp);
  amp.connect(v.out);
  if (echo) amp.connect(v.echo);
  osc.start(t);
  track(v, osc, t + dur);
}

function noise(v, kind, f, dur, vol, { at = 0, atk = 0.004, hold = 0, q = 0.8 } = {}) {
  const t = v.t + at, src = v.ctx.createBufferSource(), filter = v.ctx.createBiquadFilter();
  src.buffer = v.buf;
  src.loop = true;
  src.playbackRate.value = v.p;
  filter.type = kind;
  filter.Q.value = q;
  sweep(filter.frequency, f, v.p, t, dur);
  src.connect(filter).connect(envelope(v.ctx, t, dur, vol, atk, hold)).connect(v.out);
  src.start(t, v.rand() * 1.9);
  track(v, src, t + dur);
}

function pick(v, list) {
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
  for (let i = 0; i < count; i++) tone(v, 'sine', hz(pick(v, SPARKLE_NOTES)), 0.25, vol, { at: at + v.rand() * span });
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

function thump(v, at, vol, f = 130, dur = 0.3) {
  tone(v, 'sine', [f, f * 0.28], dur, vol, { at });
  noise(v, 'lowpass', [f * 9, f], dur * 0.8, vol * 0.7, { at });
}

const FX = {
  shoot(v) {
    tone(v, 'triangle', [980, 260], 0.11, 0.3);
    tone(v, 'square', [1960, 700], 0.05, 0.05);
    noise(v, 'highpass', 2600, 0.04, 0.16);
  },
  shootHeavy(v) {
    tone(v, 'sawtooth', [420, 80], 0.22, 0.26, { lp: [2600, 300] });
    tone(v, 'sine', [190, 48], 0.24, 0.42);
    noise(v, 'lowpass', [3200, 400], 0.13, 0.3);
  },
  shootSpray(v) {
    noise(v, 'bandpass', [5400, 2400], 0.07, 0.75, { q: 2 });
    noise(v, 'bandpass', [4200, 1800], 0.08, 0.55, { at: 0.035, q: 2 });
    tone(v, 'triangle', [1400, 800], 0.05, 0.16);
  },
  shootLob(v) {
    tone(v, 'sine', [240, 640], 0.17, 0.34, { atk: 0.01 });
    tone(v, 'triangle', [480, 1280], 0.12, 0.07);
    noise(v, 'lowpass', 900, 0.04, 0.14);
  },
  boulder(v) {
    tone(v, 'sine', [120, 44], 0.36, 0.5);
    tone(v, 'triangle', [75, 50], 0.32, 0.22, { vib: [24, 0.3] });
    noise(v, 'lowpass', [600, 120], 0.38, 0.6, { atk: 0.02 });
  },
  splat(v) {
    noise(v, 'lowpass', [2400, 300], 0.14, 0.38);
    noise(v, 'bandpass', [1000, 450], 0.11, 0.4, { at: 0.03, q: 2.5 });
    tone(v, 'sine', [340, 90], 0.1, 0.28);
  },
  splash(v) {
    noise(v, 'bandpass', [1100, 3800], 0.32, 0.7, { atk: 0.012, q: 1.2 });
    noise(v, 'highpass', 5200, 0.26, 0.16, { at: 0.04, atk: 0.02 });
    tone(v, 'sine', [520, 170], 0.12, 0.26);
  },
  clash(v) {
    noise(v, 'bandpass', [7000, 2200], 0.1, 0.8, { q: 3 });
    tone(v, 'square', [2400, 380], 0.09, 0.08, { lp: 5000 });
    tone(v, 'triangle', [1100, 210], 0.16, 0.34);
    tone(v, 'sine', [3300, 2900], 0.22, 0.09, { at: 0.01 });
    noise(v, 'lowpass', [1800, 300], 0.12, 0.3, { at: 0.02 });
  },
  hitTree(v) {
    tone(v, 'triangle', [330, 170], 0.09, 0.42);
    tone(v, 'sine', [660, 500], 0.04, 0.12);
    noise(v, 'bandpass', 900, 0.05, 0.5, { q: 3 });
  },
  hitRock(v) {
    noise(v, 'bandpass', 2400, 0.05, 0.6, { q: 4 });
    tone(v, 'triangle', [1250, 760], 0.04, 0.2);
    tone(v, 'sine', [210, 140], 0.07, 0.28);
  },
  hitCrystal(v) {
    tone(v, 'sine', 2093, 0.26, 0.2);
    tone(v, 'sine', 3136, 0.18, 0.1);
    tone(v, 'sine', 5274, 0.09, 0.06);
    noise(v, 'highpass', 6500, 0.02, 0.14);
  },
  hitFlesh(v) {
    noise(v, 'lowpass', [1700, 250], 0.08, 0.42);
    tone(v, 'sine', [250, 100], 0.09, 0.32);
    tone(v, 'square', [420, 200], 0.04, 0.06, { lp: 1500 });
  },
  breakTree(v) {
    tone(v, 'sawtooth', [210, 120, 90], 0.34, 0.24, { atk: 0.02, vib: [34, 0.3], lp: [1400, 600] });
    noise(v, 'bandpass', [1800, 900], 0.3, 0.3, { atk: 0.05, q: 6 });
    noise(v, 'highpass', 3200, 0.3, 0.1, { at: 0.3, atk: 0.06 });
    thump(v, 0.36, 0.6);
  },
  breakRock(v) {
    thump(v, 0, 0.5, 150, 0.26);
    noise(v, 'lowpass', [1800, 200], 0.34, 0.3);
    rubble(v, 6, 0.03, 0.055, 1300, 0.7);
  },
  breakCrystal(v) {
    noise(v, 'bandpass', 3200, 0.03, 0.7, { q: 4 });
    noise(v, 'highpass', 4800, 0.32, 0.22);
    for (let i = 0; i < 7; i++) tone(v, 'sine', 2200 + v.rand() * 4600, 0.16 + v.rand() * 0.22, 0.07, { at: v.rand() * 0.14 });
  },
  breakBush(v) {
    for (let i = 0; i < 4; i++) {
      noise(v, 'bandpass', [3000 + v.rand() * 1500, 5200], 0.1, 0.55 - i * 0.1, { at: i * 0.07, atk: 0.025, q: 1.2 });
    }
    noise(v, 'lowpass', 500, 0.08, 0.25);
  },
  luckyBreak(v) {
    seq(v, 'triangle', [84, 88, 91, 96], 0.07, 0.22, 0.2);
    seq(v, 'square', [72, 76, 79, 84], 0.07, 0.12, 0.04);
    sparkles(v, 6, 0.3, 0.4);
  },
  boomPod(v) {
    tone(v, 'triangle', [900, 100], 0.06, 0.3);
    tone(v, 'sine', [165, 32], 0.6, 0.7);
    tone(v, 'sawtooth', [90, 30], 0.5, 0.3, { lp: [800, 80] });
    tone(v, 'sine', [230, 110], 0.42, 0.12, { at: 0.08, vib: [14, 0.2] });
    noise(v, 'lowpass', [4200, 120], 0.55, 0.6);
  },
  hitmarker(v) {
    tone(v, 'sine', [2400, 2000], 0.03, 0.2);
    tone(v, 'sine', [3100, 2700], 0.045, 0.18, { at: 0.035 });
    tone(v, 'square', 1800, 0.02, 0.05);
  },
  crit(v) {
    tone(v, 'square', [1600, 2500], 0.05, 0.08);
    tone(v, 'sine', 3200, 0.16, 0.2, { at: 0.045 });
    tone(v, 'sine', 4800, 0.1, 0.09, { at: 0.045 });
    noise(v, 'highpass', 7000, 0.035, 0.16);
  },
  hurt(v) {
    tone(v, 'sawtooth', [310, 140], 0.2, 0.26, { lp: [1300, 300] });
    tone(v, 'sine', [205, 90], 0.18, 0.32);
    noise(v, 'lowpass', 900, 0.07, 0.3);
  },
  lowHealth(v) {
    tone(v, 'sine', [72, 42], 0.14, 0.6);
    tone(v, 'sine', [64, 40], 0.16, 0.45, { at: 0.2 });
    noise(v, 'lowpass', 180, 0.08, 0.3);
    noise(v, 'lowpass', 160, 0.08, 0.22, { at: 0.2 });
  },
  knockedOut(v) {
    tone(v, 'triangle', [540, 110], 0.55, 0.3, { vib: [9, 0.06] });
    tone(v, 'square', [270, 55], 0.55, 0.08, { lp: 900 });
    thump(v, 0.5, 0.45, 95, 0.22);
  },
  respawn(v) {
    tone(v, 'sine', [220, 880], 0.36, 0.2, { atk: 0.03, hold: 0.1 });
    seq(v, 'sine', [72, 76, 79, 84], 0.06, 0.28, 0.14, 0.1);
    noise(v, 'highpass', [2000, 8000], 0.3, 0.07, { atk: 0.12 });
  },
  xp(v) {
    const f = hz(pick(v, [84, 86, 88, 91, 93]));
    tone(v, 'sine', [f, f * 1.5], 0.08, 0.22);
    tone(v, 'triangle', f * 2, 0.05, 0.06);
  },
  levelUp(v) {
    seq(v, 'triangle', [72, 76, 79, 84, 88], 0.075, 0.2, 0.2);
    seq(v, 'square', [60, 64, 67, 72, 76], 0.075, 0.12, 0.04);
    for (const m of [84, 88, 91]) tone(v, 'triangle', hz(m), 0.45, 0.11, { at: 0.4, hold: 0.12 });
    noise(v, 'highpass', 6000, 0.3, 0.06, { at: 0.4, atk: 0.02 });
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
    for (const [i, m] of [67, 72, 76, 79].entries()) tone(v, 'sine', hz(m), 0.55, 0.14, { at: i * 0.09, atk: 0.06 });
    tone(v, 'triangle', [196, 392], 0.6, 0.1, { atk: 0.25 });
    noise(v, 'highpass', [3000, 9000], 0.6, 0.06, { atk: 0.3 });
  },
  evolve(v) {
    noise(v, 'bandpass', [300, 5200], 0.34, 0.5, { atk: 0.28, q: 1.5 });
    tone(v, 'sawtooth', [98, 392], 0.32, 0.16, { atk: 0.2, lp: [600, 3000] });
    brass(v, [72, 76, 79], 0.3, 0.13);
    brass(v, [72, 76, 79], 0.44, 0.13);
    brass(v, [60, 72, 76, 79, 84], 0.6, 0.6);
    tone(v, 'sine', [131, 65], 0.5, 0.4, { at: 0.6 });
    sparkles(v, 8, 0.62, 0.34);
  },
  jump(v) {
    tone(v, 'sine', [270, 640], 0.14, 0.26, { atk: 0.008 });
    tone(v, 'triangle', [540, 1280], 0.1, 0.06);
  },
  land(v) {
    tone(v, 'sine', [165, 70], 0.09, 0.36);
    noise(v, 'lowpass', 650, 0.05, 0.3);
  },
  stomp(v) {
    thump(v, 0, 0.7, 135, 0.36);
    tone(v, 'sine', 415, 0.5, 0.08);
    tone(v, 'sine', 622, 0.4, 0.05);
    tone(v, 'triangle', 207, 0.45, 0.07);
  },
  swimEnter(v) {
    tone(v, 'sine', [430, 140], 0.1, 0.3);
    noise(v, 'bandpass', [900, 2600], 0.22, 0.55, { atk: 0.02, q: 1.2 });
    bubbles(v, 3, 0.1);
  },
  dive(v) {
    tone(v, 'sine', [540, 130], 0.28, 0.26);
    noise(v, 'lowpass', [2600, 300], 0.3, 0.3);
    bubbles(v, 3, 0.14, 0.08);
  },
  surface(v) {
    noise(v, 'bandpass', [600, 4200], 0.26, 0.7, { atk: 0.03, q: 1.2 });
    noise(v, 'highpass', 5500, 0.2, 0.14, { at: 0.08, atk: 0.02 });
    tone(v, 'sine', [200, 660], 0.15, 0.24, { atk: 0.01 });
  },
  geyser(v) {
    noise(v, 'bandpass', [250, 3200], 0.85, 0.6, { atk: 0.5, q: 1.3 });
    noise(v, 'highpass', 4000, 0.45, 0.16, { at: 0.45, atk: 0.05 });
    tone(v, 'sine', [50, 115], 0.75, 0.3, { atk: 0.2, hold: 0.3, vib: [18, 0.25] });
  },
  warpIn(v) {
    tone(v, 'sine', [1700, 160], 0.6, 0.24, { vib: [16, 0.12] });
    tone(v, 'triangle', [2550, 240], 0.6, 0.08, { vib: [16, 0.12] });
    noise(v, 'bandpass', [5000, 400], 0.55, 0.25, { q: 2 });
  },
  warpOut(v) {
    tone(v, 'sine', [180, 1900], 0.28, 0.2, { atk: 0.02, hold: 0.2, vib: [20, 0.1] });
    tone(v, 'sine', [900, 2500], 0.06, 0.3, { at: 0.27 });
    noise(v, 'highpass', 3000, 0.05, 0.25, { at: 0.27 });
  },
  blobSquish(v) {
    tone(v, 'sine', [310, 150], 0.16, 0.3, { vib: [28, 0.35] });
    tone(v, 'sine', [190, 340], 0.08, 0.16, { at: 0.07 });
    noise(v, 'lowpass', [1400, 350], 0.12, 0.26);
  },
  spitterSpit(v) {
    noise(v, 'bandpass', [2800, 900], 0.07, 0.6, { q: 3 });
    tone(v, 'sine', [720, 250], 0.1, 0.24);
    tone(v, 'square', [360, 180], 0.05, 0.05, { lp: 1200 });
  },
  golemStep(v) {
    thump(v, 0, 0.65, 88, 0.28);
    noise(v, 'bandpass', 1500, 0.03, 0.35, { q: 2 });
  },
  sentinelZap(v) {
    tone(v, 'sawtooth', [1800, 200], 0.16, 0.24, { vib: [90, 0.4], lp: 4000 });
    tone(v, 'square', [2400, 300], 0.12, 0.08);
    noise(v, 'highpass', 5000, 0.15, 0.22);
    noise(v, 'bandpass', 3000, 0.04, 0.45, { at: 0.11, q: 5 });
  },
  critterDie(v) {
    tone(v, 'sine', [1350, 500], 0.13, 0.3, { vib: [30, 0.1] });
    noise(v, 'bandpass', [1500, 4000], 0.14, 0.42, { at: 0.1, atk: 0.02, q: 1.5 });
    tone(v, 'sine', 2637, 0.12, 0.07, { at: 0.1 });
  },
  goldenChime(v) {
    for (const [i, m] of [88, 93, 96, 100].entries()) {
      tone(v, 'sine', hz(m), 0.5, 0.14, { at: i * 0.08 });
      tone(v, 'sine', hz(m) * 2.76, 0.2, 0.03, { at: i * 0.08 });
    }
    noise(v, 'highpass', 8000, 0.3, 0.04, { at: 0.24, atk: 0.05 });
  },
  meteorWarn(v) {
    for (let i = 0; i < 3; i++) {
      tone(v, 'square', [622, 932], 0.2, 0.1, { at: i * 0.26, atk: 0.02, hold: 0.1, lp: [1800, 2600] });
      tone(v, 'sine', [311, 466], 0.2, 0.14, { at: i * 0.26, hold: 0.1 });
    }
  },
  meteorImpact(v) {
    thump(v, 0, 0.8, 145, 0.7);
    noise(v, 'bandpass', 2500, 0.04, 0.6, { q: 2 });
    noise(v, 'lowpass', [5000, 100], 0.6, 0.4);
    rubble(v, 4, 0.14, 0.08, 1100, 0.4);
  },
  meteorFinale(v) {
    for (const [at, size] of [[0, 1], [0.16, 0.7], [0.36, 0.85]]) {
      thump(v, at, 0.8 * size, 150, 0.9);
      noise(v, 'bandpass', 2400, 0.05, 0.6 * size, { at, q: 2 });
    }
    tone(v, 'sine', [60, 24], 1.8, 0.6, { at: 0.4, hold: 0.4, vib: [13, 0.2] });
    noise(v, 'lowpass', [900, 60], 1.7, 0.5, { at: 0.5, hold: 0.3 });
    tone(v, 'sawtooth', [1400, 90], 0.9, 0.1, { lp: [5000, 400] });
    rubble(v, 8, 0.5, 0.13, 1800, 0.5);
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
    brass(v, [62, 69], 0, 0.14);
    brass(v, [62, 69], 0.16, 0.1);
    brass(v, [66, 74, 78], 0.3, 0.45);
    seq(v, 'sine', [100, 105], 0.07, 0.3, 0.12, 0.5);
    noise(v, 'highpass', 7000, 0.03, 0.14, { at: 0.5 });
  },
  moonWake(v) {
    tone(v, 'sawtooth', [48, 82, 40], 1.9, 0.5, { atk: 0.35, hold: 0.8, vib: [23, 0.18], lp: [180, 950, 160] });
    tone(v, 'sawtooth', [72, 123, 60], 1.9, 0.2, { atk: 0.4, hold: 0.8, vib: [17, 0.2], lp: [250, 1300, 200] });
    tone(v, 'sine', [42, 58, 30], 1.9, 0.6, { atk: 0.3, hold: 0.9 });
    noise(v, 'bandpass', [250, 800, 200], 1.8, 0.9, { atk: 0.45, hold: 0.6, q: 1.5 });
  },
  moonHit(v) {
    thump(v, 0, 0.6, 195, 0.3);
    noise(v, 'bandpass', 800, 0.1, 0.6, { q: 2 });
    tone(v, 'sawtooth', [115, 70], 0.3, 0.25, { vib: [30, 0.2], lp: 600 });
    tone(v, 'triangle', 330, 0.26, 0.08);
  },
  moonDown(v) {
    tone(v, 'sawtooth', [150, 60, 26], 2.3, 0.3, { atk: 0.05, hold: 0.8, vib: [8, 0.12], lp: [900, 300, 120] });
    tone(v, 'sine', [90, 30], 2.2, 0.4, { hold: 0.6 });
    for (let i = 0; i < 12; i++) {
      noise(v, 'bandpass', 1800 - i * 110 + v.rand() * 300, 0.12, 0.6, { at: 0.1 + i * 0.16 + v.rand() * 0.08, q: 2 });
    }
    thump(v, 0.7, 0.5, 110, 0.4);
    thump(v, 1.4, 0.55, 105, 0.4);
    thump(v, 2.1, 0.9, 105, 0.8);
    noise(v, 'lowpass', [5000, 90], 0.75, 0.4, { at: 2.1 });
    seq(v, 'sine', [84, 88, 91, 96], 0.09, 0.4, 0.1, 2.45);
  },
  shipLand(v) {
    tone(v, 'sawtooth', [420, 110], 0.7, 0.18, { atk: 0.05, hold: 0.3, vib: [40, 0.05], lp: [2000, 500] });
    noise(v, 'bandpass', [3000, 500], 0.7, 0.35, { atk: 0.05, hold: 0.3, q: 1.5 });
    thump(v, 0.7, 0.5, 120, 0.2);
    noise(v, 'highpass', 4500, 0.3, 0.12, { at: 0.72, atk: 0.02 });
  },
  shipBoard(v) {
    noise(v, 'bandpass', [500, 2600], 0.15, 0.4, { atk: 0.04, q: 1.5 });
    for (const [i, m] of [74, 78, 81, 86].entries()) tone(v, 'sawtooth', hz(m), 0.16, 0.1, { at: 0.1 + i * 0.07, lp: [2800, 900] });
    tone(v, 'sine', [110, 220], 0.5, 0.2, { at: 0.08, atk: 0.1, hold: 0.15 });
  },
  strike(v) {
    tone(v, 'sine', [2600, 340], 0.5, 0.2, { atk: 0.3 });
    tone(v, 'triangle', [2620, 345], 0.5, 0.06, { atk: 0.3 });
    thump(v, 0.5, 0.8, 150, 0.36);
    noise(v, 'bandpass', 2200, 0.04, 0.5, { at: 0.5, q: 2 });
  },
  shipCrash(v) {
    noise(v, 'bandpass', [2400, 700], 0.5, 0.8, { q: 0.8 });
    for (const f of [311, 467, 733, 1090]) tone(v, 'square', f, 0.4, 0.05, { lp: 3000 });
    tone(v, 'sawtooth', [900, 80], 0.5, 0.12, { lp: [3000, 300] });
    thump(v, 0.02, 0.7, 125, 0.6);
    rubble(v, 6, 0.3, 0.11, 2200, 0.5);
  },
  dash(v) {
    noise(v, 'bandpass', [700, 4200], 0.16, 0.9, { atk: 0.03, q: 1.5 });
    tone(v, 'sine', [300, 900], 0.1, 0.12, { atk: 0.02 });
  },
  grapple(v) {
    noise(v, 'bandpass', 2600, 0.03, 0.5, { q: 3 });
    tone(v, 'square', [900, 1400], 0.05, 0.08, { lp: 3000 });
    noise(v, 'bandpass', [500, 2600], 0.45, 0.7, { at: 0.06, atk: 0.12, q: 1.2 });
  },
  stasis(v) {
    tone(v, 'sine', [520, 130], 0.9, 0.22, { atk: 0.02, vib: [6, 0.04] });
    tone(v, 'triangle', [1040, 260], 0.7, 0.08, { atk: 0.05, echo: true });
    noise(v, 'lowpass', [1800, 300], 0.6, 0.25, { atk: 0.05 });
  },
  plantTurret(v) {
    noise(v, 'bandpass', 1200, 0.03, 0.6, { q: 2 });
    tone(v, 'sine', [185, 90], 0.08, 0.36);
    tone(v, 'square', [300, 640], 0.12, 0.08, { at: 0.09, atk: 0.02, hold: 0.06, lp: 2000 });
    noise(v, 'bandpass', 3000, 0.02, 0.5, { at: 0.22, q: 3 });
    tone(v, 'triangle', 880, 0.06, 0.14, { at: 0.22 });
  },
  uiHover(v) {
    tone(v, 'sine', [1400, 1750], 0.04, 0.14);
  },
  uiClick(v) {
    tone(v, 'sine', [700, 1250], 0.05, 0.22);
    tone(v, 'triangle', 2400, 0.02, 0.06);
  },
  uiDeny(v) {
    tone(v, 'square', 220, 0.09, 0.12, { hold: 0.04, lp: 1200 });
    tone(v, 'square', 165, 0.15, 0.12, { at: 0.1, hold: 0.06, lp: 1000 });
  },
  potatoTick(v) {
    noise(v, 'bandpass', 3400, 0.025, 0.5, { q: 6 });
    tone(v, 'sine', [1900, 1500], 0.035, 0.2);
    tone(v, 'square', 950, 0.02, 0.05, { lp: 2500 });
  },
  potatoToss(v) {
    noise(v, 'bandpass', [600, 2600, 900], 0.34, 0.45, { atk: 0.08, q: 1.4 });
    tone(v, 'sine', [520, 1150, 640], 0.32, 0.12, { atk: 0.04 });
  },
  potatoBlast(v) {
    tone(v, 'triangle', [1200, 90], 0.08, 0.3);
    thump(v, 0, 1, 140, 0.9);
    tone(v, 'sawtooth', [160, 30], 0.9, 0.3, { lp: [1500, 90] });
    noise(v, 'lowpass', [6000, 80], 1.2, 0.8, { hold: 0.1 });
    noise(v, 'bandpass', 2600, 0.06, 0.7, { q: 2 });
    rubble(v, 10, 0.15, 0.07, 1600, 0.5);
  },
  countdownTick(v) {
    tone(v, 'sine', 880, 0.1, 0.24);
    tone(v, 'triangle', 1760, 0.04, 0.07);
  },
  joinGame(v) {
    tone(v, 'sine', [320, 640], 0.05, 0.16);
    seq(v, 'triangle', [72, 79, 84], 0.09, 0.28, 0.18, 0.03);
    seq(v, 'sine', [84, 91, 96], 0.09, 0.3, 0.06, 0.03);
  },
};

const BIG = new Set([
  'luckyBreak', 'boomPod', 'hurt', 'knockedOut', 'respawn', 'levelUp', 'cardOffer', 'evolveOffer', 'evolve',
  'meteorWarn', 'meteorImpact', 'meteorFinale', 'eclipseStart', 'swarmStart', 'gravityStart', 'bountyStart',
  'moonWake', 'moonHit', 'moonDown', 'shipLand', 'shipBoard', 'strike', 'shipCrash', 'joinGame', 'potatoBlast',
]);

const TUNED = new Set([
  'hitCrystal', 'luckyBreak', 'xp', 'respawn', 'levelUp', 'cardOffer', 'cardPick', 'evolveOffer', 'evolve',
  'goldenChime', 'meteorWarn', 'gravityStart', 'bountyStart', 'shipBoard', 'uiHover', 'uiClick', 'uiDeny',
  'countdownTick', 'joinGame', 'potatoTick',
]);

const MAJ = [0, 4, 7], MIN = [0, 3, 7], MAJ7 = [0, 4, 7, 11], MIN7 = [0, 3, 7, 10];
const MINMAJ7 = [0, 3, 7, 11], DIM7 = [0, 3, 6, 9];
const MINOR_PENTA = [0, 3, 5, 7, 10], DARK_PENTA = [0, 1, 3, 7, 8];
const BASS_STEP = { x: 0, f: 7, o: 12 };

const MOODS = {
  menu: {
    bpm: 72, swing: 0, key: 57, bars: 2, gain: 0.24,
    chords: [[0, MIN7], [-4, MAJ7], [5, MIN7], [-5, MIN7]],
    pad: { wave: 'triangle', vol: 0.6, atk: 1.2, rel: 2, det: 6, lp: 800 },
    lead: {
      mode: 'arp', patch: 'keys', oct: 0, span: 2, rise: 0, vol: 0.26,
      rhythms: ['x.......x.....x.', 'x.....x.....x...', '....x.......x.x.', 'x...........x...'],
      shapes: [[1], [2, -1], [-1]],
    },
    bass: { pattern: 'x.......x.......', wave: 'triangle', vol: 0.16, len: 7, hold: 0.5, lp: 300 },
    drums: [['kick', 'x...............', 0.18]],
    sparkle: 0,
  },
  day: {
    bpm: 132, swing: 0, key: 57, scale: MINOR_PENTA, bars: 1, gain: 0.42,
    chords: [[0, MIN], [3, MAJ], [-2, MAJ], [5, MAJ]],
    pad: { wave: 'sawtooth', vol: 0.2, atk: 0.05, rel: 0.4, det: 9, lp: 800 },
    lead: {
      mode: 'tune', patch: 'bite', oct: 12, vol: 0.26,
      rhythms: ['x.xx..x.x.xx..x.', 'x..x..x.x..x.xx.', 'xx.x..x.x.x..x..', 'x.x..xx.x..x.x..'],
    },
    bass: { pattern: 'x.x.x.xox.x.x.fo', wave: 'sawtooth', vol: 0.26, len: 1.7, hold: 0.4, lp: [800, 240] },
    drums: [
      ['kick', 'x...x..xx...x...', 0.5],
      ['snare', '....x.......x...', 0.22],
      ['hat', 'x.x.x.x.x.x.x.x.', 0.1, 0.2],
    ],
    fill: 'snare', sparkle: 0,
  },
  night: {
    bpm: 116, swing: 0, key: 57, scale: MINOR_PENTA, bars: 1, gain: 0.445,
    chords: [[0, MIN7], [0, MIN7], [-4, MAJ7], [-5, MIN7]],
    pad: { wave: 'sawtooth', vol: 0.2, atk: 0.3, rel: 0.8, det: 12, lp: 450 },
    lead: {
      mode: 'tune', patch: 'bite', oct: 0, vol: 0.2,
      rhythms: ['x.....x...x.....', 'x..x........x...', '..x.....x..x....', 'x.......x.x.....'],
    },
    bass: { pattern: 'x.x.x...x.x...xo', wave: 'sawtooth', vol: 0.26, len: 1.7, hold: 0.4, lp: [600, 180] },
    drums: [
      ['kick', 'x.......x..x....', 0.45],
      ['snare', '............x...', 0.14],
      ['hat', '..x...x...x...x.', 0.08, 0.12],
    ],
    crickets: 0.35, sparkle: 0,
  },
  danger: {
    bpm: 160, swing: 0, key: 62, bars: 1, gain: 0.465,
    chords: [[0, MIN], [0, MIN], [-4, MAJ], [-2, MAJ]],
    pad: { wave: 'sawtooth', vol: 0.22, atk: 0.05, rel: 0.3, det: 10, lp: 700 },
    lead: {
      mode: 'arp', patch: 'chip', oct: 0, span: 2, rise: 0, vol: 0.26,
      rhythms: ['x.xx.xx.x.xx.xx.', 'xx.xx.x.xx.xx.x.', 'x.x.xx.xx.x.xxx.'],
      shapes: [[1], [2, -1], [-1], [1, 1, -2]],
    },
    bass: { pattern: 'x.x.x.x.x.x.x.xo', wave: 'sawtooth', vol: 0.26, len: 1.6, hold: 0.4, lp: [900, 250] },
    stabs: { pattern: '..x..x....x..x..', vol: 0.1 },
    drums: [
      ['kick', 'x...x...x...x.x.', 0.5],
      ['snare', '....x.......x..o', 0.25],
      ['hat', 'x.x.x.x.x.x.x.x.', 0.13, 0.4],
      ['shaker', 'xxxxxxxxxxxxxxxx', 0.04],
    ],
    fill: 'snare', riser: 0.1, sparkle: 0,
  },
  boss: {
    bpm: 92, swing: 0.15, key: 52, scale: DARK_PENTA, bars: 1, gain: 0.31,
    chords: [[0, MIN], [1, MAJ], [0, MIN], [-2, MIN]],
    pad: { wave: 'sawtooth', vol: 0.3, atk: 0.2, rel: 0.5, det: 12, lp: 500 },
    lead: {
      mode: 'tune', patch: 'growl', oct: 12, vol: 0.26,
      rhythms: ['x.....x.....x...', 'x.......x...x.x.', 'x...x.......x...'],
    },
    bass: { pattern: 'x.....x.x.....xo', wave: 'sawtooth', vol: 0.4, len: 2.5, hold: 0.4, lp: [500, 150] },
    drums: [
      ['stomp', 'x.......x.......', 0.9],
      ['kick', '......x.......xx', 0.5],
      ['snare', '....x.......x...', 0.35],
      ['shaker', '..x...x...x...x.', 0.06],
    ],
    fill: 'kick', sparkle: 0,
  },
  eclipse: {
    bpm: 56, swing: 0, key: 61, bars: 2, gain: 0.175,
    chords: [[0, MINMAJ7], [6, MINMAJ7], [0, MINMAJ7], [3, DIM7]],
    pad: { wave: 'triangle', vol: 0.4, atk: 2, rel: 2.5, det: 28, lp: 800 },
    lead: {
      mode: 'arp', patch: 'glass', oct: 12, span: 1, rise: 0, vol: 0.2,
      rhythms: ['x...........x...', '......x.........', 'x.......x.....x.', '..........x.....'],
      shapes: [[2, -1], [-1], [3, -2]],
    },
    drums: [['kick', 'x...............................', 0.3]],
    drone: 0.28, sparkle: 0.15,
  },
  ship: {
    bpm: 124, swing: 0, key: 62, bars: 1, gain: 0.3,
    chords: [[0, MAJ7], [2, MAJ], [4, MIN7], [7, MAJ]],
    pad: { wave: 'triangle', vol: 0.3, atk: 0.3, rel: 0.8, det: 9, lp: [700, 2200] },
    lead: {
      mode: 'arp', patch: 'chip', oct: 0, span: 2, rise: 1, vol: 0.26,
      rhythms: ['x.x.x.x.x.x.x.x.', 'x.xxx.x.x.xxx.x.', 'x.x.x.xxx.x.x.xx'],
      shapes: [[1], [2, -1], [1, 1, 1, -2]],
    },
    bass: { pattern: 'x.......x.....o.', wave: 'triangle', vol: 0.22, len: 6, hold: 0.5, lp: 500 },
    drums: [
      ['kick', 'x.......x.......', 0.45],
      ['hat', '..x...x...x...x.', 0.1, 0.1],
    ],
    riser: 0.12, sparkle: 0.4,
  },
};

const LEAD = {
  keys(v, f, len, vol) {
    tone(v, 'triangle', f, 0.9, vol, { lp: [1800, 500], echo: true });
  },
  bite(v, f, len, vol) {
    tone(v, 'sawtooth', f, 0.24, vol * 0.7, { lp: [3200, 600], echo: true });
    tone(v, 'square', f, 0.14, vol * 0.4, { lp: [2000, 700] });
  },
  chip(v, f, len, vol) {
    tone(v, 'square', f, 0.16, vol * 0.5, { lp: [2600, 900], echo: true });
    tone(v, 'triangle', f, 0.2, vol * 0.6);
  },
  growl(v, f, len, vol) {
    for (const det of [-9, 9]) {
      tone(v, 'sawtooth', f, len, vol * 0.6, { atk: 0.04, hold: len * 0.6, det, vib: [5.5, 0.012], lp: [700, 1700, 900] });
    }
  },
  glass(v, f, len, vol) {
    tone(v, 'sine', f, 2.4, vol, { atk: 0.09, det: -18, echo: true });
    tone(v, 'sine', f, 2.4, vol, { atk: 0.09, det: 22 });
  },
};

const DRUM = {
  kick(v, vol) {
    tone(v, 'sine', [150, 46], 0.2, vol);
    noise(v, 'lowpass', 1200, 0.02, vol * 0.3);
  },
  snare(v, vol) {
    noise(v, 'bandpass', 1900, 0.12, vol * 1.6, { q: 0.9 });
    tone(v, 'triangle', [220, 150], 0.08, vol * 0.5);
  },
  hat(v, vol) {
    noise(v, 'highpass', 7500, 0.035, vol);
  },
  shaker(v, vol) {
    noise(v, 'bandpass', 5200, 0.07, vol * 2, { atk: 0.02, q: 1.5 });
  },
  stomp(v, vol) {
    thump(v, 0, vol, 115, 0.55);
    tone(v, 'sawtooth', [58, 29], 0.4, vol * 0.3, { lp: [400, 90] });
  },
};

function chordTones(m, slot) {
  const [root, intervals] = m.chords[slot % m.chords.length];
  return intervals.map((i) => m.key + root + i);
}

function snap(midi, tones) {
  let best = tones[0];
  for (const t of tones) {
    const near = t + 12 * Math.round((midi - t) / 12);
    if (Math.abs(near - midi) < Math.abs(best - midi)) best = near;
  }
  return best;
}

function fold(midi, floor) {
  return floor + mod(midi - floor, 12);
}

function bounce(i, n) {
  const k = mod(i, 2 * (n - 1));
  return k < n ? k : 2 * (n - 1) - k;
}

function musicEngine(kit, bus, echo) {
  const { ctx, rand } = kit;
  const roll = (list) => list[Math.floor(rand() * list.length)];
  let name = null, m = null, deck = null, step = 0, next = 0, stepDur = 0, motif = null, line = [], tones = [];

  function freshMotif() {
    const rhythm = roll(m.lead.rhythms), degs = [];
    let d = Math.floor(rand() * 5);
    for (const c of rhythm) {
      if (c !== 'x') continue;
      degs.push(d);
      d = clamp(d + roll([-2, -1, -1, 0, 1, 1, 2]), -1, 7);
    }
    return { rhythm, degs };
  }

  function mutate(src) {
    const degs = src.degs.slice();
    for (let n = 0; n < 2; n++) {
      const i = Math.floor(rand() * degs.length);
      degs[i] = clamp(degs[i] + roll([-1, 1]), -1, 7);
    }
    return { rhythm: src.rhythm, degs };
  }

  function degree(d) {
    const n = m.scale.length;
    return m.key + m.lead.oct + 12 * Math.floor(d / n) + m.scale[mod(d, n)];
  }

  function tuneBar(bar) {
    const phase = bar % 4, out = new Array(16);
    if (phase === 0) motif = !motif || rand() < 0.25 ? freshMotif() : mutate(motif);
    const src = phase === 2 ? freshMotif() : phase === 1 ? mutate(motif) : motif;
    let i = 0, last = 0;
    for (let s = 0; s < 16; s++) {
      if (src.rhythm[s] !== 'x') continue;
      const note = degree(src.degs[i++]);
      out[s] = s % 8 === 0 ? snap(note, tones) : note;
      last = s;
    }
    if (phase === 3) out[last] = snap(out[last], [tones[0]]);
    return out;
  }

  function arpBar(bar) {
    const { span, rise, oct, rhythms, shapes } = m.lead, ladder = [], out = new Array(16);
    for (let o = 0; o < span; o++) for (const t of tones) ladder.push(t + oct + 12 * o);
    ladder.push(tones[0] + oct + 12 * span);
    ladder.sort((a, b) => a - b);
    const rhythm = roll(rhythms), shape = roll(shapes);
    let i = rise ? (bar % 4) * rise : Math.floor(rand() * ladder.length), n = 0;
    for (let s = 0; s < 16; s++) {
      if (rhythm[s] !== 'x') continue;
      out[s] = ladder[bounce(i, ladder.length)];
      i += rand() < 0.15 ? roll([-2, 2, 3]) : shape[n++ % shape.length];
    }
    return out;
  }

  function padChord(v, span) {
    const p = m.pad, floor = m.key - 5;
    for (const t of tones) {
      for (const det of [-p.det, p.det]) {
        tone(v, p.wave, hz(fold(t, floor)), span + p.rel, p.vol / tones.length, { atk: p.atk, hold: span - p.atk, det, lp: p.lp });
      }
    }
  }

  function drone(v, span) {
    const f = hz(fold(tones[0], 36)), dur = span + 2.5, shape = { atk: 1.5, hold: span - 1.5 };
    tone(v, 'sine', f, dur, m.drone, { ...shape, det: -14 });
    tone(v, 'sine', f, dur, m.drone, { ...shape, det: 14 });
    tone(v, 'triangle', f * 1.5, dur, m.drone * 0.25, { ...shape, det: 9 });
    noise(v, 'bandpass', [300, 700, 300], dur, m.drone * 1.5, { ...shape, q: 2 });
  }

  function sparkle(v) {
    const at = Math.floor(rand() * 12) * stepDur, first = Math.floor(rand() * tones.length);
    for (let i = 0; i < 4; i++) {
      const note = tones[(first + i) % tones.length] + 24 + (i > 1 ? 12 : 0);
      tone(v, 'sine', hz(note), 0.5, 0.05, { at: at + i * stepDur * 0.5, echo: true });
    }
  }

  function crickets(v) {
    const at = Math.floor(rand() * 14) * stepDur, f = 4100 + rand() * 500;
    for (let i = 0; i < 3; i++) tone(v, 'sine', f, 0.03, 0.035, { at: at + i * 0.05, atk: 0.002 });
  }

  function riser(v) {
    const dur = stepDur * 16;
    noise(v, 'bandpass', [500, 5000], dur, m.riser, { atk: dur * 0.9, q: 2 });
  }

  function startBar(v, bar) {
    const span = m.bars * 16 * stepDur;
    tones = chordTones(m, Math.floor(bar / m.bars));
    line = m.lead.mode === 'tune' ? tuneBar(bar) : arpBar(bar);
    if (bar % m.bars === 0) {
      padChord(v, span);
      if (m.drone) drone(v, span);
    }
    if (rand() < m.sparkle) sparkle(v);
    if (m.crickets && rand() < m.crickets) crickets(v);
    if (m.riser && bar % 4 === 3) riser(v);
  }

  function gap(s) {
    let n = 1;
    while (n < 8 && line[s + n] === undefined) n++;
    return n;
  }

  function playLead(v, s) {
    if (line[s] !== undefined) LEAD[m.lead.patch](v, hz(line[s]), gap(s) * stepDur, m.lead.vol);
  }

  function playBass(v, s) {
    const b = m.bass, offset = BASS_STEP[b.pattern[s]];
    if (offset === undefined) return;
    const f = hz(fold(tones[0], 36) + offset), dur = b.len * stepDur, shape = { atk: 0.008, hold: dur * b.hold };
    tone(v, b.wave, f, dur, b.vol, { ...shape, lp: b.lp });
    tone(v, 'sine', f, dur, b.vol * 0.5, shape);
  }

  function playStabs(v, s) {
    if (m.stabs.pattern[s] !== 'x') return;
    for (const t of tones) tone(v, 'sawtooth', hz(fold(t, m.key)), 0.14, m.stabs.vol, { lp: [2600, 700] });
  }

  function playDrums(v, s, bar) {
    for (const [drum, pattern, vol, ghost = 0] of m.drums) {
      const c = pattern[step % pattern.length];
      if (c === 'x') DRUM[drum](v, vol);
      else if (c === 'o') DRUM[drum](v, vol * 0.45);
      else if (rand() < ghost) DRUM[drum](v, vol * 0.35);
    }
    if (m.fill && bar % 4 === 3 && s >= 12 && rand() < 0.6) DRUM[m.fill](v, 0.3);
  }

  function playStep(t) {
    const s = step % 16, bar = (step - s) / 16, v = voice(kit, deck, t, 1);
    if (s === 0) startBar(v, bar);
    playLead(v, s);
    if (m.bass) playBass(v, s);
    if (m.stabs) playStabs(v, s);
    playDrums(v, s, bar);
  }

  function setMood(mood, when) {
    if (mood === name) return;
    if (!MOODS[mood]) throw new Error(`audio: unknown music mood "${mood}"`);
    if (deck) deck.gain.setTargetAtTime(0, when, FADE_TIME_CONSTANT);
    name = mood;
    m = MOODS[mood];
    stepDur = 15 / m.bpm;
    deck = ctx.createGain();
    deck.gain.setValueAtTime(0, when);
    deck.gain.setTargetAtTime(m.gain, when, FADE_TIME_CONSTANT);
    deck.connect(bus);
    echo.delay.delayTime.setTargetAtTime(3 * stepDur, when, 0.2);
    step = 0;
    motif = null;
    next = Math.max(next, when + 0.03);
  }

  function resync() {
    step += mod(-step, 16);
    next = ctx.currentTime + 0.03;
  }

  function schedule(until) {
    if (!m) return;
    if (next < ctx.currentTime) resync();
    while (next < until) {
      playStep(next + (step % 2) * m.swing * stepDur);
      step++;
      next += stepDur;
    }
  }

  return { setMood, schedule };
}

export function create(ctx, seed) {
  const rand = mulberry32(seed), out = masterChain(ctx), sfx = ctx.createGain(), musicBus = ctx.createGain();
  musicBus.gain.value = MUSIC_GAIN;
  sfx.connect(out);
  musicBus.connect(out);
  const echo = echoSend(ctx, musicBus);
  const kit = { ctx, rand, buf: noiseBuffer(ctx, rand), echo: echo.input };
  const music = musicEngine(kit, musicBus, echo);
  let voices = [];

  function loudness(v, t) {
    return (v.level * (v.end - t)) / (v.end - v.t);
  }

  function steal(v, t) {
    v.out.gain.setTargetAtTime(0, t, 0.006);
    for (const src of v.srcs) src.stop(t + 0.04);
    voices.splice(voices.indexOf(v), 1);
  }

  function admit(level, t) {
    voices = voices.filter((v) => v.end > t);
    if (voices.length < MAX_VOICES) return true;
    let quietest = voices[0];
    for (const v of voices) if (loudness(v, t) < loudness(quietest, t)) quietest = v;
    if (level < loudness(quietest, t)) return false;
    steal(quietest, t);
    return true;
  }

  function play(name, { volume = 1, pitch = 1 } = {}, when = ctx.currentTime) {
    const level = volume * (BIG.has(name) ? 4 : 1);
    if (volume < 0.002 || !admit(level, when)) return;
    const bus = ctx.createGain(), spread = TUNED.has(name) ? 0.006 : 0.05;
    bus.gain.value = volume;
    bus.connect(sfx);
    const v = voice(kit, bus, when, pitch * (1 + (rand() * 2 - 1) * spread));
    v.level = level;
    FX[name](v);
    voices.push(v);
  }

  return {
    play,
    schedule: music.schedule,
    setMusic: (mood, when = ctx.currentTime) => music.setMood(mood, when),
    setVolume: (level) => out.gain.setTargetAtTime(level, ctx.currentTime, 0.02),
    voiceCount: () => voices.length,
  };
}

let ctx = null, engine = null, timer = 0, mood = 'menu', volume = 1, paused = false;

function tick() {
  engine.schedule(ctx.currentTime + LOOKAHEAD);
}

function applyPaused() {
  if (paused) {
    clearInterval(timer);
    timer = 0;
    ctx.suspend();
    return;
  }
  ctx.resume();
  if (!timer) timer = setInterval(tick, TICK_MS);
}

export const audio = {
  unlock() {
    if (!ctx) {
      ctx = new AudioContext();
      engine = create(ctx, Date.now());
      engine.setVolume(volume);
      engine.setMusic(mood);
    }
    applyPaused();
  },
  setMusic(next) {
    if (!MOODS[next]) throw new Error(`audio: unknown music mood "${next}"`);
    mood = next;
    if (engine) engine.setMusic(next);
  },
  play(name, opts) {
    if (!FX[name]) throw new Error(`audio: unknown effect "${name}"`);
    if (engine && !paused) engine.play(name, opts);
  },
  setVolume(master) {
    volume = master;
    if (engine) engine.setVolume(master);
  },
  setPaused(value) {
    paused = value;
    if (ctx) applyPaused();
  },
  names: Object.keys(FX),
};
