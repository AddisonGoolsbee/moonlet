// Tone's package entry creates an AudioContext on import, before the autoplay unlock, so its modules are imported directly.
import * as Tone from 'tone/build/esm/classes.js';
import { getContext, setContext } from 'tone/build/esm/core/Global.js';

const MAX_VOICES = 24;
const MUSIC_GAIN = 0.2;
const FADE = 1.5;

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const mod = (a, n) => ((a % n) + n) % n;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const rnd = (n) => Math.floor(Math.random() * n);
const pick = (list) => list[rnd(list.length)];
const fold = (midi, floor) => floor + mod(midi - floor, 12);
const bounce = (i, n) => (mod(i, 2 * n - 2) < n ? mod(i, 2 * n - 2) : 2 * n - 2 - mod(i, 2 * n - 2));
const arp = (notes, gap, p, at = 0) => notes.map((m, i) => [at + i * gap, Object.assign([...p], { 2: hz(m) })]);

const THUD = [1,,130,,,.16,,,-1.04,2.36,,,,1];
const BOOM = [1,,500,,,.28,,,-3.61,4.74,,,,2.5];
const RUBBLE = [1,,1300,,,.3,,,,,,,.06,1.5,,,,,,.8];

const FX = {
  shoot: [.11,,980,,,.055,1,,-23.6,158,,,,.15],
  shootHeavy: [.15,,420,,,.12,2,,-5.8,19.6,,,,.3,,,,,,,-1000],
  shootSpray: [.1,,4800,,,.048,,,-105,766,,,,1.5],
  shootLob: [.11,,240,.01,,.08,,,2.77,27.2],
  boulder: [.14,,120,.02,,.144,,,-.634,1.06,,,,.8],
  splat: [.088,,900,,,.07,,,-16.5,85,,,,2],
  splash: [.068,,1100,.012,,.154,,,8.52,65.4,,,,4.5],
  hitTree: [.16,,330,,,.045,1,,-4.86,26.2,,,,.4],
  hitRock: [.18,,1500,,,.03,1,,-31.4,244,,,,.6],
  hitCrystal: [.082,,2090,,,.13,1],
  hitFlesh: [.13,,250,,,.045,,,-5.09,33.9,,,,1],
  breakTree: [[0, [.11,,150,.02,,.16,2,,,,,,.03,.2,,,,,,.6,-700]], [.3, [.044,,,.06,,.12,4,,,,,,,,,,,,,,1600]], [.36, THUD, .21]],
  breakRock: [[0, THUD, .11], [.03, RUBBLE, .075]],
  breakCrystal: [.081,,4400,,.05,.135,,,,,,,.045,.2,,,,,,.6],
  breakBush: [.12,,3500,,,.18,,,,,,,.07,3,,,,,,.8],
  luckyBreak: [...arp([84, 88, 91, 96], .07, [.085,,,,,.11,1]), ...arp([103, 108], .12, [.03,,,,,.125], .35)],
  boomPod: [[0, BOOM, .15], [0, [.11,,165,,,.24,,,-.902,1.21]]],
  hitmarker: [.038,,2400,,.05,.015,,,-20,,700,.035],
  crit: [.076,,1600,,.05,.065,,.7,,,1600,.045],
  hurt: [.12,,310,,,.1,2,,-2.46,6.76,,,,.2,,,,,,,-500],
  lowHealth: [[0, [.24,,72,,,.07,,,-.554,1.65]], [.2, [.18,,64,,,.08,,,-.376,.881]]],
  knockedOut: [[0, [.14,,540,,,.275,1,,-3.12,4.52]], [.5, THUD, .16]],
  respawn: [[0, [.11,,220,.03,.1,.115,,,1.69,14.1]], ...arp([72, 76, 79, 84], .06, [.074,,,,,.14], .1)],
  xp: [.086,,1320,,,.04,,,16.5],
  levelUp: [...arp([72, 76, 79, 84, 88], .075, [.11,,,,,.1,1]), ...arp([84, 88, 91], 0, [.06,,,,.12,.165,1], .4)],
  cardOffer: [[0, [.091,,800,.03,,.045,,,20.1,585,,,,2]], ...arp([79, 84], .09, [.091,,,,,.12,1], .08)],
  cardPick: [.095,,1320,,.07,.075,1,,,,441,.07],
  evolveOffer: arp([67, 72, 76, 79], .09, [.073,,,.06,,.245]),
  evolve: [[0, [.096,,300,.28,,.03,,,5.03,242,,,,2]], ...arp([72, 76, 79], 0, [.035,,440,.015,.07,.0275,2,,,,,,,,,,,,,,-900], .3), ...arp([72, 76, 79], 0, [.035,,440,.015,.07,.0275,2,,,,,,,,,,,,,,-900], .44), ...arp([60, 72, 76, 79, 84], 0, [.035,,,.015,.3,.142,2,,,,,,,,,,,,,,-900], .6), [.6, [.15,,131,,,.25,,,-.367,.37]]],
  jump: [.085,,270,.008,,.066,,,3.33,32.6],
  land: [.13,,165,,,.045,,,-3.14,20.1,,,,.8],
  stomp: [[0, THUD, .2], [0, [.034,,207,,,.25,1,.7]]],
  swimEnter: [[0, [.056,,900,.02,,.1,,,8.68,74.5,,,,1.5]], [.1, [.013,,500,,,.136,,,17.8,,,,.055]]],
  dive: [[0, [.084,,540,,,.14,,,-5.49,14.9,,,,1]], [.14, [.015,,500,,,.136,,,17.8,,,,.055]]],
  surface: [.063,,600,.03,,.115,,,8.98,207,,,,4.5],
  geyser: [.17,,250,.5,,.175,,,1.5,20.8,,,,3],
  warpIn: [.083,,1700,,,.3,,,-13.4,20.2,,,,.3],
  warpOut: [[0, [.12,,180,.02,.2,.03,,,3.03,103]], [.27, [.14,,900,,,.03,,,30.6,908,,,,.5]]],
  blobSquish: [.099,,310,,,.096,,,-2.81,9.07,150,.07,,.5],
  spitterSpit: [.094,,720,,,.05,,,-15.2,99.4,,,,1.2],
  golemStep: [.18,,88,,,.14,,,-.791,2.02,,,,1],
  sentinelZap: [.095,,1800,,,.08,2,,-49.4,275,,,,,90],
  critterDie: [[0, [.048,,1350,,,.065,,,-20.6,99.9]], [.1, [.048,,1500,.02,,.06,,,21,250,,,,1.5]]],
  goldenChime: arp([88, 93, 96, 100], .08, [.055,,,,,.25,,.8]),
  meteorWarn: [.062,,622,,.6,.01,5,,2.52,6.27,,,.26,,,,,,,.5,-1100],
  meteorImpact: [[0, BOOM, .17], [0, THUD, .15], [.14, RUBBLE, .06]],
  meteorFinale: [[0, BOOM, .24], [.16, BOOM, .17], [.36, BOOM, .21], [.4, [.18,,60,,.4,.7,,,-.0611,.0204,,,,.5]], [.5, RUBBLE, .11]],
  eclipseStart: [[0, [.095,,311,.4,.4,.35,,,-.286,.0951]], [0, [.095,,313,.4,.4,.35,,,-.288,.0957]], [0, [.076,,55,.5,.5,.25]], [0, [.03,,440,.6,.3,.3,1,,-.407,.136]]],
  swarmStart: [.17,,60,.3,.4,.15,2,,.125,.229,,,,.3,27,,,,,,-700],
  gravityStart: [[0, [.13,,180,.15,.3,.25,,,.546,1.85]], ...arp([72, 76, 79, 84, 88, 91], .11, [.047,,,,,.15], .25)],
  bountyStart: [...arp([62, 69], 0, [.038,,440,.015,.07,.0275,2,,,,,,,,,,,,,,-900]), ...arp([62, 69], 0, [.038,,440,.015,.07,.0275,2,,,,,,,,,,,,,,-900], .16), ...arp([66, 74, 78], 0, [.038,,,.015,.22,.107,2,,,,,,,,,,,,,,-900], .3), ...arp([100, 105], .07, [.05,,,,,.15], .5)],
  moonWake: [.43,,48,.35,.8,.3,2,,.152,-.168,,,,.8,23,,,,,,-700],
  moonHit: [.2,,195,,,.15,2,,-1.53,3.54,,,,1,,,,,,,-600],
  moonDown: [[0, [.11,,150,.05,.8,.725,2,,-.229,.0822,,,,,8,,,,,,-400]], [.1, RUBBLE, .087], [.7, THUD, .13], [1.4, THUD, .15], [2.1, BOOM, .25], ...arp([84, 88, 91, 96], .09, [.031,,,,,.2], 2.45)],
  shipLand: [[0, [.077,,420,.05,.3,.175,2,,-1.61,1.7,,,,1,,,,,,,-1500]], [.7, THUD, .16]],
  shipBoard: [[0, [.1,,500,.04,,.055,,,11,308,,,,2]], ...arp([74, 78, 81, 86], .07, [.052,,,,,.08,2,,,,,,,,,,,,,,-900], .1), [.08, [.1,,110,.1,.15,.125,,,.305,.61]]],
  strike: [[0, [.074,,2600,.3,,.1,,,-21.2,36.8]], [.5, THUD, .21], [.5, [.12,,2200,,,.02,,,,,,,,1]]],
  shipCrash: [[0, [.16,,2400,,,.25,,,-11.8,16.8,,,,1.5]], [0, [.026,,311,,,.2,5,,,,,,,,156,,,,,,-1500]], [.02, THUD, .18], [.3, RUBBLE, .092]],
  dash: [.071,,700,.03,,.065,,,15.7,490,,,,2],
  grapple: [[0, [.056,,2600,,,.015,,,,,,,,.5]], [.06, [.063,,500,.12,,.165,,,3.66,34.2,,,,1.5]]],
  stasis: [.16,,520,.02,,.44,,,-1.6,1.33,,,,.15,,,.12],
  plantTurret: [[0, [.19,,185,,,.04,,,-3.33,21.4,,,,.8]], [.09, [.035,,300,.02,.06,.02,5,,3.79,35.8,,,,,,,,,,,-1000]], [.22, [.087,,880,,,.03,1,,,,,,,.1]]],
  uiHover: [.074,,1400,,,.02,,,15.6,97.6],
  uiClick: [.11,,700,,,.025,,,16.2,255],
  uiDeny: [.053,,220,,.16,.045,5,,,,-55,.1,,,,,,,,,-600],
  potatoTick: [.13,,1900,,,.0175,,,-25.7,154,,,,.1],
  potatoToss: [.052,,600,.08,,.13,,,25,-150,,,,1.5],
  potatoBlast: [[0, [.14,,2000,,.1,.66,,,-12.3,9.99,,,,3]], [0, [.14,,140,,,.36,,,-.479,.418]], [.15, RUBBLE, .061]],
  countdownTick: [.085,,880,,,.05,,.8],
  joinGame: [[0, [.07,,320,,,.025,,,8.87,177]], ...arp([72, 79, 84], .09, [.079,,,,,.14,1], .03), ...arp([84, 91, 96], .09, [.026,,,,,.15], .03)],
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

let ctx = null, sfx = null, music = null, bufs = null, current = null, mood = 'menu', volume = 1, paused = false, voices = [];

function startMusic() {
  const transport = getContext().transport, m = MOODS[mood];
  current?.stop();
  current = deck(m, music);
  transport.bpm.value = m.bpm;
  transport.swing = m.swing;
}

function render(ZZFX, spec) {
  const layers = Array.isArray(spec[0]) ? spec : [[0, spec]];
  // Pitch randomness is applied per play through playbackRate, so the render uses none.
  const parts = layers.map(([at, [vol, , ...rest], gain = 1]) => [Math.round(at * ctx.sampleRate), ZZFX.buildSamples(vol * gain, 0, ...rest)]);
  const buf = ctx.createBuffer(1, Math.max(...parts.map(([at, s]) => at + s.length)), ctx.sampleRate), data = buf.getChannelData(0);
  for (const [at, s] of parts) s.forEach((x, i) => (data[at + i] += x));
  return buf;
}

function admit(level, now) {
  voices = voices.filter((v) => v.end > now);
  if (voices.length < MAX_VOICES) return true;
  const loudness = (v) => (v.level * (v.end - now)) / (v.end - v.start);
  const quietest = voices.reduce((a, v) => (loudness(v) < loudness(a) ? v : a));
  if (level < loudness(quietest)) return false;
  quietest.gain.gain.setTargetAtTime(0, now, 0.006);
  quietest.src.stop(now + 0.04);
  voices.splice(voices.indexOf(quietest), 1);
  return true;
}

function play(name, { volume = 1, pitch = 1 }) {
  const now = ctx.currentTime, level = volume * (BIG.has(name) ? 4 : 1);
  if (volume < 0.002 || !admit(level, now)) return;
  const src = ctx.createBufferSource(), gain = ctx.createGain();
  src.buffer = bufs[name];
  src.playbackRate.value = pitch * (1 + (Math.random() * 2 - 1) * (TUNED.has(name) ? 0.006 : 0.05));
  gain.gain.value = volume;
  src.connect(gain).connect(sfx);
  src.start(now);
  voices.push({ src, gain, level, start: now, end: now + src.buffer.duration / src.playbackRate.value });
}

function applyPaused() {
  if (paused) ctx.suspend();
  else ctx.resume();
}

export const audio = {
  unlock() {
    if (!ctx) {
      ctx = new AudioContext();
      setContext(ctx);
      const dest = getContext().destination;
      dest.chain(
        new Tone.Compressor({ threshold: -10, knee: 8, ratio: 8, attack: 0.003, release: 0.15 }),
        new Tone.Compressor({ threshold: -3, knee: 0, ratio: 20, attack: 0.003, release: 0.01 }),
        new Tone.WaveShaper((x) => (Math.abs(x) < 0.7 ? x : Math.sign(x) * (0.7 + 0.25 * Math.tanh((Math.abs(x) - 0.7) / 0.25)))),
      );
      dest.volume.value = Tone.gainToDb(volume);
      sfx = ctx.createGain();
      Tone.connect(sfx, dest);
      music = new Tone.Gain(MUSIC_GAIN).connect(dest);
      startMusic();
      getContext().transport.scheduleRepeat((time) => current.play(time), '16n');
      getContext().transport.start();
      // ZzFX opens its own AudioContext when its module loads, so it is imported only now and that context closed.
      import('zzfx').then(({ ZZFX }) => {
        ZZFX.audioContext.close();
        ZZFX.sampleRate = ctx.sampleRate;
        bufs = Object.fromEntries(Object.entries(FX).map(([name, spec]) => [name, render(ZZFX, spec)]));
      });
    }
    applyPaused();
  },
  setMusic(next) {
    if (!MOODS[next]) throw new Error(`audio: unknown music mood "${next}"`);
    if (next === mood) return;
    mood = next;
    if (ctx) startMusic();
  },
  play(name, opts = {}) {
    if (!FX[name]) throw new Error(`audio: unknown effect "${name}"`);
    if (bufs && !paused) play(name, opts);
  },
  setVolume(level) {
    volume = level;
    if (ctx) getContext().destination.volume.rampTo(Tone.gainToDb(level), 0.02);
  },
  setPaused(value) {
    paused = value;
    if (ctx) applyPaused();
  },
  names: Object.keys(FX),
};
