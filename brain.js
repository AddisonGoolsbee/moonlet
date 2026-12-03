import fs from 'node:fs';

export const INPUTS = [
  'hp', 'level', 'tier', 'reach', 'ability', 'swimming', 'diving', 'resting', 'hurt',
  'prey', 'preyGap', 'preyHp', 'preyLevel', 'preyAim', 'preyFiring', 'preyReach', 'preyGrudge', 'preyLeader',
  'threatGap', 'playersNear', 'crittersNear', 'waterGap', 'springsGap',
  'hill', 'bounty', 'potato', 'danger', 'moon', 'eclipse', 'flood', 'reign',
];
export const OUTPUTS = ['engage', 'farm', 'retreat', 'range', 'lean', 'strafeRate', 'jump', 'dive', 'ability', 'charge', 'wade'];
export const HIDDEN = 16;
export const N_IN = INPUTS.length;
export const N_OUT = OUTPUTS.length;
export const N_WEIGHTS = HIDDEN * (N_IN + 1) + N_OUT * (HIDDEN + 1);
export const OUT = Object.fromEntries(OUTPUTS.map((name, i) => [name, i]));

export function makeBrain(weights) {
  if (weights.length !== N_WEIGHTS) throw new Error(`brain needs ${N_WEIGHTS} weights, got ${weights.length}`);
  return { w: Float64Array.from(weights), hidden: new Float64Array(HIDDEN) };
}

export function think(brain, x, out) {
  const { w, hidden } = brain;
  let k = 0;
  for (let h = 0; h < HIDDEN; h++) {
    let sum = w[k++];
    for (let i = 0; i < N_IN; i++) sum += w[k++] * x[i];
    hidden[h] = Math.tanh(sum);
  }
  for (let o = 0; o < N_OUT; o++) {
    let sum = w[k++];
    for (let h = 0; h < HIDDEN; h++) sum += w[k++] * hidden[h];
    out[o] = Math.tanh(sum);
  }
  return out;
}

export function seedWeights(random) {
  const w = new Float64Array(N_WEIGHTS), spread = Math.sqrt(3 / N_IN) * 1.5;
  for (let h = 0; h < HIDDEN; h++) for (let i = 1; i <= N_IN; i++) w[h * (N_IN + 1) + i] = (random() * 2 - 1) * spread;
  return w;
}

export const brainFile = (weights, extra) => ({ inputs: INPUTS, outputs: OUTPUTS, hidden: HIDDEN, ...extra, weights: Array.from(weights) });

export function readBrain(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.inputs.join() !== INPUTS.join() || data.outputs.join() !== OUTPUTS.join() || data.hidden !== HIDDEN) {
    throw new Error(`${file} was trained for a different brain layout`);
  }
  return data.weights;
}
