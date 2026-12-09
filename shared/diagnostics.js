const kinds = new Set(['frame-error', 'message-error', 'runtime-error', 'frame-gap', 'snapshot-gap', 'graphics-lost', 'graphics-restored']);
const errors = new Set(['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError']);
const bounded = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

export function faultFields(input) {
  if (!input || !kinds.has(input.kind)) return null;
  const out = { kind: input.kind };
  if (errors.has(input.error)) out.error = input.error;
  if (typeof input.file === 'string' && /^(?:main|chunk)(?:-[A-Z0-9]{8})?\.js$/.test(input.file) &&
      bounded(input.line, 10000000) && bounded(input.col, 10000000)) {
    Object.assign(out, { file: input.file, line: input.line, col: input.col });
  }
  if (bounded(input.ms, 86400000)) out.ms = input.ms;
  return out;
}
