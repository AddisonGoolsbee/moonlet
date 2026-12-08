// Bundles the sound player into build/sound-player and prints the page to open.
import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname, out = path.join(here, '../../build/sound-player');
fs.mkdirSync(out, { recursive: true });
await esbuild.build({ entryPoints: [path.join(here, 'page.js')], bundle: true, format: 'iife', outfile: path.join(out, 'page.bundle.js'), logLevel: 'warning' });
fs.copyFileSync(path.join(here, 'index.html'), path.join(out, 'index.html'));
console.log(path.join(out, 'index.html'));
