#!/usr/bin/env node
// Compiles brain.wat into the brain.wasm that brain.js loads. Run it after editing brain.wat and commit both.
import fs from 'node:fs';
import path from 'node:path';
import initWabt from 'wabt';

const ROOT = path.join(import.meta.dirname, '..');
const wat = fs.readFileSync(path.join(ROOT, 'brain.wat'), 'utf8');
const wasm = (await initWabt()).parseWat('brain.wat', wat).toBinary({}).buffer;
fs.writeFileSync(path.join(ROOT, 'brain.wasm'), wasm);
console.log(`brain.wasm ${wasm.length} bytes`);
