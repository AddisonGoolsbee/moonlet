import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import WebSocket from 'ws';
import { mulberry32, SHOT_KIND } from '../shared/world.js';

const started = performance.now();
const peers = [], faults = [];
let browser;
async function until(label, read, ms = 6000) {
  const end = performance.now() + ms;
  do {
    if (faults.length) throw new Error(faults[0]);
    const value = await read();
    if (value) return value;
    await sleep(50);
  } while (performance.now() < end);
  throw new Error(`Timed out: ${label}`);
}

async function run() {
  assert.ok(process.env.CHROME, 'Set CHROME to the local Chrome executable');
  const port = Number(execFileSync('tools/port', { encoding: 'utf8' })) + 9;
  const url = `http://127.0.0.1:${port}`;
  Object.assign(process.env, { HOST: '127.0.0.1', PORT: String(port), SEED: '4242', MOONLET_DEV: '0', MOONLET_PRECOMPRESS: '0' });
  delete process.env.MOONLET_ROOM;
  Math.random = mulberry32(4242);
  const { onDev } = await import('../server.js');
  const { players } = await import('../server/state.js');
  browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--num-raster-threads=1'] });
  const page = await browser.newPage({ viewport: { width: 320, height: 240 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => faults.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && m.text().startsWith('Moonlet ')) faults.push(m.text()); });
  await until('production bundle', async () => {
    const res = await fetch(url).catch(() => null);
    return res?.ok && /src="\/build\/main-[A-Z0-9]{8}\.js"/.test(await res.text());
  }, 15000);
  const shells = new Map(), landed = new Set();
  const rows = await Promise.all(Array.from({ length: 4 }, (_, i) => new Promise((resolve, reject) => {
    const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws', { origin: url });
    peers.push(ws);
    ws.on('error', reject);
    ws.on('message', (text) => {
      const m = JSON.parse(text);
      if (m.t === 'hello') ws.send(JSON.stringify({ t: 'join', name: `peer${i}` }));
      if (m.t === 'you') resolve({ ws, id: m.id });
      if (i !== 0) return;
      if (m.t === 'sh') for (const s of m.s) if (s[12] === SHOT_KIND.shell) shells.set(s[1], s[0]);
      if (m.t === 'sx' && m.hit === 1) landed.add(m.id);
    });
  })));
  const shooters = rows.slice(0, 2);
  onDev(players.get(rows[0].id), { k: 'calm', bots: 0 }, Date.now());
  for (const [i, { id }] of shooters.entries()) onDev(players.get(id), { k: 'level', n: 20, cls: ['lobber', 'gloop'][i] }, Date.now());
  await page.goto(`${url}/?lite&name=viewer`, { waitUntil: 'domcontentloaded' });
  const viewId = await until('five players in the browser', () => page.evaluate(() => {
    const game = window.__moonlet;
    return game?.me.playing && game.roster.size === 5 && game.me.id;
  }));
  await page.evaluate((shell) => {
    const game = window.__moonlet, shots = game.shots, gl = document.querySelector('#game').getContext('webgl2');
    const clear = gl.clear.bind(gl), remove = shots.delete.bind(shots);
    window.probe = { clears: 0, retired: {} };
    gl.clear = (...args) => { window.probe.clears++; return clear(...args); };
    shots.delete = (id) => {
      if (shots.get(id)?.kind === shell) window.probe.retired[id] = window.probe.clears;
      return remove(id);
    };
  }, SHOT_KIND.shell);
  for (const { ws, id } of shooters) ws.send(JSON.stringify({ t: 'fire', d: players.get(id).f, e: 0, c: 0 }));
  const ids = await until('both shells landed on the server', () => {
    const fired = shooters.map(({ id }) => shells.get(id));
    return fired.every((id) => landed.has(id)) && fired;
  });
  await until('browser drew after both impacts', () => page.evaluate((ids) => ids.every((id) => window.probe.clears > window.probe.retired[id]), ids));
  const viewer = players.get(viewId), initial = [...viewer.f];
  await page.keyboard.down('ArrowLeft');
  await until('server received player input after both impacts', () => viewer.f.some((n, i) => Math.abs(n - initial[i]) > 0.02));
  await page.keyboard.up('ArrowLeft');
  assert.deepEqual(faults, []);
}

let deadline;
try {
  await Promise.race([run(), new Promise((_, reject) => {
    deadline = setTimeout(() => reject(new Error('Multiplayer smoke exceeded 30 seconds')), 30000);
  })]);
  console.log(`Five players, both shell impacts, rendering and input passed in ${((performance.now() - started) / 1000).toFixed(1)}s`);
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  for (const ws of peers) ws.terminate();
  await browser?.close();
  clearTimeout(deadline);
  process.exit(process.exitCode ?? 0);
}
