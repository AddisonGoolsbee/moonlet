#!/usr/bin/env node
// Needs Playwright's headless Chromium once: npx playwright-core install chromium-headless-shell
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const KEYS = {
  ...Object.fromEntries([...'WASDQEFR'].map((k) => [k, `Key${k}`])),
  ...Object.fromEntries([...'12345'].map((k) => [k, `Digit${k}`])),
  SHIFT: 'Shift', SPACE: 'Space', ENTER: 'Enter', ESC: 'Escape', BACKSPACE: 'Backspace',
  LEFT: 'ArrowLeft', UP: 'ArrowUp', RIGHT: 'ArrowRight', DOWN: 'ArrowDown',
};
const USAGE = `commands:
  shot                      screenshot only
  type TEXT                 type text into the focused field
  press KEY                 tap one key
  hold STEP [STEP...]       each STEP is KEYS:MS, keys joined with +, e.g. hold W:1500 Q:400 W+F:3000 (max 5000 ms per step, 8 steps)
  click X Y [MS] [right]    mouse click at page pixel X,Y, optionally held MS
  wait MS
  quit
keys: ${Object.keys(KEYS).join(' ')}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
os.setPriority(os.constants.priority.PRIORITY_LOW);
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? null : args.splice(i, 2)[1];
};

async function start() {
  const dir = flag('dir'), url = flag('url') || 'http://127.0.0.1:8787/?lite';
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  const sock = path.join(dir, 'ctl.sock');
  fs.rmSync(sock, { force: true });

  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 680 } });
  await page.goto(url);
  await sleep(3000);

  let shotCount = 0;
  const shot = async () => {
    const file = path.join(dir, 'shots', `${String(++shotCount).padStart(4, '0')}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 72 });
    return file;
  };
  const parseKeys = (text) => {
    const names = text.toUpperCase().split('+');
    for (const n of names) if (!KEYS[n]) throw new Error(`unknown key ${n}`);
    return names;
  };

  const commands = {
    async shot() {},
    async type(text) {
      if (!text) throw new Error('type needs TEXT');
      await page.keyboard.insertText(text.slice(0, 40));
    },
    async press(name) {
      const [k] = parseKeys(name || '');
      await page.keyboard.press(KEYS[k], { delay: 60 });
      await sleep(250);
    },
    async hold(...steps) {
      if (!steps.length || steps.length > 8) throw new Error('hold needs 1 to 8 steps like W:1500');
      const plan = steps.map((s) => {
        const [k, ms] = s.split(':');
        const n = Number(ms);
        if (!(n > 0 && n <= 5000)) throw new Error(`bad duration in ${s}`);
        return [parseKeys(k), n];
      });
      for (const [names, ms] of plan) {
        for (const n of names) await page.keyboard.down(KEYS[n]);
        await sleep(ms);
        for (const n of names) await page.keyboard.up(KEYS[n]);
      }
    },
    async click(x, y, ms, button) {
      const px = Number(x), py = Number(y), opts = { button: button === 'right' || ms === 'right' ? 'right' : 'left' };
      if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error('click needs X Y');
      await page.mouse.move(px, py);
      await page.mouse.down(opts);
      await sleep(Math.min(Number(ms) > 0 ? Number(ms) : 60, 5000));
      await page.mouse.up(opts);
      await sleep(250);
    },
    async wait(ms) {
      await sleep(Math.min(Number(ms) > 0 ? Number(ms) : 1000, 10000));
    },
    async fps() {
      const fps = await page.evaluate(() => new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; performance.now() - t < 2000 ? requestAnimationFrame(f) : r(n / 2); }; requestAnimationFrame(f); }));
      return { fps };
    },
  };

  let busy = Promise.resolve();
  const server = net.createServer((conn) => {
    let buf = '';
    conn.on('error', () => {});
    conn.on('data', (d) => {
      buf += d;
      if (!buf.includes('\n')) return;
      const [name, ...rest] = JSON.parse(buf);
      busy = busy.then(async () => {
        let reply;
        if (name === 'quit') {
          reply = { ok: true, quit: true };
        } else if (!commands[name]) {
          reply = { ok: false, error: `unknown command ${name}`, usage: USAGE };
        } else {
          try {
            const extra = await commands[name](...rest);
            reply = { ok: true, ...extra, shot: await shot() };
          } catch (err) {
            reply = { ok: false, error: err.message, usage: USAGE };
          }
        }
        conn.end(JSON.stringify(reply) + '\n');
        if (name === 'quit') {
          await browser.close();
          server.close();
          fs.rmSync(sock, { force: true });
          process.exit(0);
        }
      });
    });
  });
  browser.on('disconnected', () => process.exit(1));
  server.listen(sock, () => console.log(`ready: browser on ${url}, control socket ${sock}`));
}

function run() {
  const dir = flag('dir');
  const conn = net.connect(path.join(dir, 'ctl.sock'));
  let buf = '';
  conn.on('error', () => {
    console.error(`no browser session running in ${dir}`);
    process.exit(1);
  });
  conn.on('connect', () => conn.write(JSON.stringify(args.slice(1)) + '\n'));
  conn.on('data', (d) => { buf += d; });
  conn.on('end', () => {
    console.log(JSON.stringify(JSON.parse(buf), null, 2));
    process.exit(JSON.parse(buf).ok ? 0 : 2);
  });
}

if (args[0] === 'start') start();
else if (args[0] === 'do') run();
else console.log(`usage: browser-play.js start --dir DIR [--url URL] | browser-play.js do --dir DIR COMMAND [ARGS]\n${USAGE}`);
