#!/usr/bin/env node
// Renders player models from six sides (front, three-quarter, side, back, top, behind and above) into one image, a row per class.
// node tools/model-view/shot.js hedgehog,sprayer [--hue 28] [--out /tmp/models.png]
import esbuild from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2), flag = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const classes = args[0] || 'sprout', out = flag('out', path.join(os.tmpdir(), 'moonlet-models.png')), here = import.meta.dirname;
const CHROME = process.env.CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : path.join(os.homedir(), 'packages/moonlet-browsers/chrome-headless-shell-linux64/chrome-headless-shell'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonlet-model-view-'));
await esbuild.build({ entryPoints: [path.join(here, 'page.js')], bundle: true, format: 'iife', outfile: path.join(dir, 'page.js'), logLevel: 'warning' });
fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><meta charset="utf-8"><body><script src="page.js"></script>');
os.setPriority(os.constants.priority.PRIORITY_LOW);
const run = spawnSync(CHROME, [
  '--headless', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--virtual-time-budget=4000', '--dump-dom',
  `file://${path.join(dir, 'index.html')}?cls=${classes}&hue=${flag('hue', 28)}`,
], { encoding: 'utf8', maxBuffer: 1 << 28 });
fs.rmSync(dir, { recursive: true });
const png = run.stdout.match(/<pre id="png">data:image\/png;base64,([^<]+)<\/pre>/);
if (!png) throw new Error(`the page drew nothing: ${run.stdout.slice(0, 600)}`);
fs.writeFileSync(out, Buffer.from(png[1], 'base64'));
console.log(out);
