#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const CHROME = path.join(os.homedir(), 'packages/moonlet-browsers/chrome-headless-shell-linux64/chrome-headless-shell');
const KEYS = {
  W: ['KeyW', 'w', 87], A: ['KeyA', 'a', 65], S: ['KeyS', 's', 83], D: ['KeyD', 'd', 68],
  Q: ['KeyQ', 'q', 81], E: ['KeyE', 'e', 69], F: ['KeyF', 'f', 70], R: ['KeyR', 'r', 82],
  1: ['Digit1', '1', 49], 2: ['Digit2', '2', 50], 3: ['Digit3', '3', 51], 4: ['Digit4', '4', 52], 5: ['Digit5', '5', 53],
  SHIFT: ['ShiftLeft', 'Shift', 16],
  SPACE: ['Space', ' ', 32], ENTER: ['Enter', 'Enter', 13], ESC: ['Escape', 'Escape', 27], BACKSPACE: ['Backspace', 'Backspace', 8],
  LEFT: ['ArrowLeft', 'ArrowLeft', 37], UP: ['ArrowUp', 'ArrowUp', 38], RIGHT: ['ArrowRight', 'ArrowRight', 39], DOWN: ['ArrowDown', 'ArrowDown', 40],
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

  const chrome = spawn(CHROME, [
    '--headless', '--remote-debugging-port=0', `--user-data-dir=${path.join(dir, 'profile')}`, '--window-size=1100,680',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--mute-audio', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    chrome.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) resolve(Number(m[1]));
    });
    chrome.on('exit', () => reject(new Error('chrome exited before opening its debugging port')));
  });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message));
    else p.resolve(m.result);
  };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await cdp('Page.enable');
  await cdp('Page.navigate', { url });
  await sleep(3000);

  let shotCount = 0;
  const shot = async () => {
    const { data } = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
    const file = path.join(dir, 'shots', `${String(++shotCount).padStart(4, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    return file;
  };
  const key = (type, name) => {
    const [code, k, vk] = KEYS[name];
    const down = type === 'down';
    const enter = down && name === 'ENTER';
    return cdp('Input.dispatchKeyEvent', {
      type: down ? (enter ? 'keyDown' : 'rawKeyDown') : 'keyUp',
      code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(enter ? { text: '\r' } : {}),
    });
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
      await cdp('Input.insertText', { text: text.slice(0, 40) });
    },
    async press(name) {
      const [k] = parseKeys(name || '');
      await key('down', k);
      await sleep(60);
      await key('up', k);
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
        for (const n of names) await key('down', n);
        await sleep(ms);
        for (const n of names) await key('up', n);
      }
    },
    async click(x, y, ms, button) {
      const pos = { x: Number(x), y: Number(y), button: button === 'right' || ms === 'right' ? 'right' : 'left', clickCount: 1 };
      if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) throw new Error('click needs X Y');
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...pos });
      await sleep(Math.min(Number(ms) > 0 ? Number(ms) : 60, 5000));
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...pos });
      await sleep(250);
    },
    async wait(ms) {
      await sleep(Math.min(Number(ms) > 0 ? Number(ms) : 1000, 10000));
    },
    async fps() {
      const r = await cdp('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: 'new Promise(r => { let n = 0; const t = performance.now(); const f = () => { n++; performance.now() - t < 2000 ? requestAnimationFrame(f) : r(n / 2); }; requestAnimationFrame(f); })' });
      return { fps: r.result.value };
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
          chrome.kill();
          server.close();
          fs.rmSync(sock, { force: true });
          process.exit(0);
        }
      });
    });
  });
  chrome.on('exit', () => process.exit(1));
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
