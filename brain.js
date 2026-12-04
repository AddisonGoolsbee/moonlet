import fs from 'node:fs';
import initWabt from 'wabt';

export const HEAD_NAMES = ['move', 'target', 'fire', 'jump', 'act', 'dive'];
export const MOVES = 16;
export const SLOTS = 10;
export const HEADS = [1 + MOVES, SLOTS, 4, 2, 2, 2];
export const HEAD = Object.fromEntries(HEAD_NAMES.map((name, i) => [name, i]));
export const HEAD_OFFSET = HEADS.map((_, h) => HEADS.slice(0, h).reduce((sum, n) => sum + n, 0));
export const N_HEADS = HEADS.length;
export const N_LOGITS = HEADS.reduce((sum, n) => sum + n, 0);
export const N_OUT = N_LOGITS + 1;
export const N_IN = 315;
export const HIDDEN = [192, 128];
export const N_WEIGHTS = HIDDEN[0] * (N_IN + 1) + HIDDEN[1] * (HIDDEN[0] + 1) + N_OUT * (HIDDEN[1] + 1);
const [H1, H2] = HIDDEN;
const OFF2 = H1 * (N_IN + 1);
const OFF3 = OFF2 + H2 * (H1 + 1);

const PAD3 = Math.ceil(N_OUT / 4) * 4;
const MEM = (() => {
  let at = 0;
  const take = (floats) => {
    const off = at;
    at += Math.ceil(floats / 4) * 16;
    return off;
  };
  return {
    w1: take((N_IN + 1) * H1), w2: take((H1 + 1) * H2), w3: take((H2 + 1) * PAD3), on: take(N_IN), xs: take(N_IN), seq: take(H1),
    a1: take(H1), a2: take(H2), a3: take(PAD3), v1: take(H1), v2: take(H2), bytes: at,
  };
})();

// acc = row 0 of w plus the sum over j < n of row idx[j] times vals[j]; rows are cols4 groups of four f32 columns.
const LAYER_WAT = `(module
  (memory (export "memory") ${Math.ceil(MEM.bytes / 65536)})
  (func (export "layer") (param $w i32) (param $cols4 i32) (param $idx i32) (param $vals i32) (param $n i32) (param $acc i32)
    (local $stride i32) (local $c i32) (local $j i32) (local $row i32) (local $v v128)
    (local.set $stride (i32.shl (local.get $cols4) (i32.const 4)))
    (block $filled (loop $fill
      (br_if $filled (i32.ge_u (local.get $c) (local.get $stride)))
      (v128.store (i32.add (local.get $acc) (local.get $c)) (v128.load (i32.add (local.get $w) (local.get $c))))
      (local.set $c (i32.add (local.get $c) (i32.const 16)))
      (br $fill)))
    (block $summed (loop $rows
      (br_if $summed (i32.ge_u (local.get $j) (local.get $n)))
      (local.set $row (i32.add (local.get $w) (i32.mul (i32.load (i32.add (local.get $idx) (i32.shl (local.get $j) (i32.const 2)))) (local.get $stride))))
      (local.set $v (f32x4.splat (f32.load (i32.add (local.get $vals) (i32.shl (local.get $j) (i32.const 2))))))
      (local.set $c (i32.const 0))
      (block $done (loop $cols
        (br_if $done (i32.ge_u (local.get $c) (local.get $stride)))
        (v128.store (i32.add (local.get $acc) (local.get $c))
          (f32x4.add (v128.load (i32.add (local.get $acc) (local.get $c))) (f32x4.mul (v128.load (i32.add (local.get $row) (local.get $c))) (local.get $v))))
        (local.set $c (i32.add (local.get $c) (i32.const 16)))
        (br $cols)))
      (local.set $j (i32.add (local.get $j) (i32.const 1)))
      (br $rows)))))`;
const LAYER = new WebAssembly.Module((await initWabt()).parseWat('layer.wat', LAYER_WAT).toBinary({}).buffer);

export function makeNet(weights) {
  if (weights.length !== N_WEIGHTS) throw new Error(`brain needs ${N_WEIGHTS} weights, got ${weights.length}`);
  const { memory, layer } = new WebAssembly.Instance(LAYER).exports;
  const net = {
    w: new Float32Array(N_WEIGHTS), layer, f32: new Float32Array(memory.buffer), i32: new Int32Array(memory.buffer),
    on: new Int32Array(N_IN), xs: new Float64Array(N_IN), h1: new Float64Array(H1), h2: new Float64Array(H2), out: new Float64Array(N_OUT),
    probs: new Float64Array(N_LOGITS), d1: new Float64Array(H1), d2: new Float64Array(H2), dOut: new Float64Array(N_OUT),
  };
  for (let i = 0; i < H1; i++) net.i32[MEM.seq / 4 + i] = i + 1;
  setWeights(net, weights);
  return net;
}

// The layers are kept transposed in wasm memory, so every weight change goes through here.
export function setWeights(net, weights) {
  const { w, f32 } = net;
  w.set(weights);
  const put = (to, from, rows, cols, stride) => {
    for (let r = 0; r < rows; r++) for (let c = 0; c <= cols; c++) f32[to / 4 + c * stride + r] = w[from + r * (cols + 1) + c];
  };
  put(MEM.w1, 0, H1, N_IN, H1);
  put(MEM.w2, OFF2, H2, H1, H2);
  put(MEM.w3, OFF3, N_OUT, H2, PAD3);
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

// Math.tanh is about twice as slow as this in V8.
const tanh = (x) => 1 - 2 / (Math.exp(2 * x) + 1);
const [ON, XS, A1, A2, A3, V1, V2] = [MEM.on, MEM.xs, MEM.a1, MEM.a2, MEM.a3, MEM.v1, MEM.v2].map((off) => off / 4);

export function forward(net, x) {
  const { f32, i32, layer, h1, h2, out } = net;
  let n = 0;
  for (let i = 0; i < N_IN; i++) {
    if (x[i] === 0) continue;
    i32[ON + n] = i + 1;
    f32[XS + n++] = x[i];
  }
  layer(MEM.w1, H1 / 4, MEM.on, MEM.xs, n, MEM.a1);
  for (let h = 0; h < H1; h++) f32[V1 + h] = h1[h] = tanh(f32[A1 + h]);
  layer(MEM.w2, H2 / 4, MEM.seq, MEM.v1, H1, MEM.a2);
  for (let h = 0; h < H2; h++) f32[V2 + h] = h2[h] = tanh(f32[A2 + h]);
  layer(MEM.w3, PAD3 / 4, MEM.seq, MEM.v2, H2, MEM.a3);
  for (let o = 0; o < N_OUT; o++) out[o] = f32[A3 + o];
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
  const { on, xs } = net;
  let n = 0;
  for (let i = 0; i < N_IN; i++) {
    if (x[i] === 0) continue;
    on[n] = i + 1;
    xs[n++] = x[i];
  }
  for (let h = 0, row = 0; h < H1; h++, row += N_IN + 1) {
    const d = d1[h] * (1 - h1[h] * h1[h]);
    g[row] += d;
    for (let j = 0; j < n; j++) g[row + on[j]] += d * xs[j];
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
