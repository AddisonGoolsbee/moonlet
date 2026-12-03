import fs from 'node:fs';

export const HEAD_NAMES = ['move', 'target', 'fire', 'jump', 'act', 'dive'];
export const MOVES = 16;
export const SLOTS = 10;
export const HEADS = [1 + MOVES, SLOTS, 4, 2, 2, 2];
export const HEAD = Object.fromEntries(HEAD_NAMES.map((name, i) => [name, i]));
export const HEAD_OFFSET = HEADS.map((_, h) => HEADS.slice(0, h).reduce((sum, n) => sum + n, 0));
export const N_HEADS = HEADS.length;
export const N_LOGITS = HEADS.reduce((sum, n) => sum + n, 0);
export const N_OUT = N_LOGITS + 1;
export const N_IN = 312;
export const HIDDEN = [192, 128];
export const N_WEIGHTS = HIDDEN[0] * (N_IN + 1) + HIDDEN[1] * (HIDDEN[0] + 1) + N_OUT * (HIDDEN[1] + 1);
export const NO_LABEL = 255;
const [H1, H2] = HIDDEN;
const OFF2 = H1 * (N_IN + 1);
const OFF3 = OFF2 + H2 * (H1 + 1);

export function makeNet(weights) {
  if (weights.length !== N_WEIGHTS) throw new Error(`brain needs ${N_WEIGHTS} weights, got ${weights.length}`);
  return {
    w: Float32Array.from(weights), h1: new Float64Array(H1), h2: new Float64Array(H2), out: new Float64Array(N_OUT),
    probs: new Float64Array(N_LOGITS), d1: new Float64Array(H1), d2: new Float64Array(H2), dOut: new Float64Array(N_OUT),
  };
}

export function seedWeights(random) {
  const w = new Float32Array(N_WEIGHTS);
  const fill = (off, rows, cols, gain) => {
    const spread = gain * Math.sqrt(6 / (rows + cols));
    for (let r = 0; r < rows; r++) for (let c = 1; c <= cols; c++) w[off + r * (cols + 1) + c] = (random() * 2 - 1) * spread;
  };
  fill(0, H1, N_IN, 1);
  fill(OFF2, H2, H1, 1);
  fill(OFF3, N_OUT, H2, 0.02);
  return w;
}

export function forward(net, x) {
  const { w, h1, h2, out } = net;
  let k = 0;
  for (let h = 0; h < H1; h++) {
    let sum = w[k++];
    for (let i = 0; i < N_IN; i++) sum += w[k++] * x[i];
    h1[h] = Math.tanh(sum);
  }
  for (let h = 0; h < H2; h++) {
    let sum = w[k++];
    for (let i = 0; i < H1; i++) sum += w[k++] * h1[i];
    h2[h] = Math.tanh(sum);
  }
  for (let o = 0; o < N_OUT; o++) {
    let sum = w[k++];
    for (let i = 0; i < H2; i++) sum += w[k++] * h2[i];
    out[o] = sum;
  }
  return out[N_LOGITS];
}

// `mask` holds 1 for each option that can be taken now, starting at `maskOff`. Option 0 of every head is always open.
function softmaxes(net, mask, maskOff, sharp) {
  const { out, probs } = net;
  let off = 0;
  for (const size of HEADS) {
    let top = -Infinity, total = 0;
    for (let i = 0; i < size; i++) if (mask[maskOff + off + i]) top = Math.max(top, out[off + i]);
    for (let i = 0; i < size; i++) total += probs[off + i] = mask[maskOff + off + i] ? Math.exp((out[off + i] - top) * sharp) : 0;
    for (let i = 0; i < size; i++) probs[off + i] /= total;
    off += size;
  }
}

// Picks one open option per head into `acts` and returns the log probability of that choice. `sharp` above 1 leans toward the favourite options and below 1 spreads the choice out.
export function decide(net, x, mask, maskOff, acts, random, sharp = 1) {
  const value = forward(net, x);
  softmaxes(net, mask, maskOff, sharp);
  const { probs } = net;
  let off = 0, logp = 0;
  for (let h = 0; h < N_HEADS; h++) {
    const size = HEADS[h];
    let roll = random(), pick = 0;
    for (let i = 0; i < size; i++) {
      if (probs[off + i] === 0) continue;
      pick = i;
      roll -= probs[off + i];
      if (roll < 0) break;
    }
    acts[h] = pick;
    logp += Math.log(probs[off + pick] + 1e-12);
    off += size;
  }
  net.value = value;
  return logp;
}

function backward(net, g, x) {
  const { w, h1, h2, d1, d2, dOut } = net;
  d2.fill(0);
  let k = OFF3;
  for (let o = 0; o < N_OUT; o++) {
    const d = dOut[o];
    g[k++] += d;
    for (let i = 0; i < H2; i++) {
      d2[i] += d * w[k];
      g[k++] += d * h2[i];
    }
  }
  d1.fill(0);
  k = OFF2;
  for (let h = 0; h < H2; h++) {
    const d = d2[h] * (1 - h2[h] * h2[h]);
    g[k++] += d;
    for (let i = 0; i < H1; i++) {
      d1[i] += d * w[k];
      g[k++] += d * h1[i];
    }
  }
  k = 0;
  for (let h = 0; h < H1; h++) {
    const d = d1[h] * (1 - h1[h] * h1[h]);
    g[k++] += d;
    for (let i = 0; i < N_IN; i++) g[k++] += d * x[i];
  }
}

// Adds one sample's PPO gradient to `g` and its loss terms to `stats`.
export function accumulate(net, g, x, mask, maskOff, acts, actOff, oldLogp, adv, ret, cfg, stats) {
  const { probs, dOut } = net;
  const value = forward(net, x);
  softmaxes(net, mask, maskOff, 1);
  let off = 0, logp = 0;
  for (let h = 0; h < N_HEADS; h++) {
    logp += Math.log(probs[off + acts[actOff + h]] + 1e-12);
    off += HEADS[h];
  }
  const ratio = Math.exp(logp - oldLogp);
  const clipped = Math.min(1 + cfg.clip, Math.max(1 - cfg.clip, ratio));
  const live = ratio * adv <= clipped * adv;
  const pull = live ? -adv * ratio : 0;
  off = 0;
  let entropy = 0;
  for (let h = 0; h < N_HEADS; h++) {
    const size = HEADS[h], took = acts[actOff + h];
    let ent = 0;
    for (let i = 0; i < size; i++) ent -= probs[off + i] * Math.log(probs[off + i] + 1e-12);
    for (let i = 0; i < size; i++) {
      const p = probs[off + i];
      dOut[off + i] = pull * ((i === took ? 1 : 0) - p) + cfg.entropy * p * (Math.log(p + 1e-12) + ent);
    }
    entropy += ent;
    off += size;
  }
  dOut[N_LOGITS] = cfg.valueCoef * (value - ret);
  backward(net, g, x);
  stats.n++;
  stats.policy += -Math.min(ratio * adv, clipped * adv);
  stats.value += 0.5 * (value - ret) * (value - ret);
  stats.entropy += entropy;
  stats.kl += oldLogp - logp;
  if (ratio !== clipped) stats.clipped++;
}

// Adds one sample's imitation gradient to `g`: cross entropy toward the coach's choice on every head that has one, plus the value loss.
export function imitate(net, g, x, mask, maskOff, labels, labelOff, ret, cfg, stats) {
  const { probs, dOut } = net;
  const value = forward(net, x);
  softmaxes(net, mask, maskOff, 1);
  let off = 0;
  for (let h = 0; h < N_HEADS; h++) {
    const size = HEADS[h], want = labels[labelOff + h], taught = want !== NO_LABEL && mask[maskOff + off + want] === 1;
    let best = 0;
    for (let i = 0; i < size; i++) {
      const p = probs[off + i];
      if (p > probs[off + best]) best = i;
      dOut[off + i] = taught ? p - (i === want ? 1 : 0) : 0;
    }
    if (taught) {
      stats.heads++;
      stats.policy += -Math.log(probs[off + want] + 1e-12);
      if (best === want) stats.agree++;
    }
    off += size;
  }
  dOut[N_LOGITS] = cfg.valueCoef * (value - ret);
  backward(net, g, x);
  stats.n++;
  stats.value += 0.5 * (value - ret) * (value - ret);
}

export function writeBrain(file, weights, extra = {}) {
  const bytes = Buffer.from(Float32Array.from(weights).buffer);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ inputs: N_IN, hidden: HIDDEN, heads: HEADS, ...extra, weights: bytes.toString('base64') }));
  fs.renameSync(`${file}.tmp`, file);
}

export function readBrain(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.inputs !== N_IN || String(data.hidden) !== String(HIDDEN) || String(data.heads) !== String(HEADS)) {
    throw new Error(`${file} was trained for a different brain layout`);
  }
  const bytes = Buffer.from(data.weights, 'base64');
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4).slice();
}
