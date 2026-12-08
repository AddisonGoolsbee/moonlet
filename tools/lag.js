#!/usr/bin/env node
// Watches a server as a spectator and reports how late it runs: snapshot cadence, the server clock's own steps, ping, and how long after a shot reaches its target the hit message arrives.
// node tools/lag.js [ws://127.0.0.1:8787/ws] [seconds]    safe against the live game: it never joins
import WebSocket from 'ws';

const [url = 'ws://127.0.0.1:8787/ws', seconds = '20'] = process.argv.slice(2);
const ws = new WebSocket(url, { origin: url.replace(/^ws/, 'http').replace(/\/ws.*$/, '') });
const gaps = [], steps = [], pings = [], hits = [], shots = new Map();
let offset = -Infinity, last = 0, lastNow = 0;

ws.on('message', (raw) => {
  const m = JSON.parse(raw), t = performance.now();
  if (m.t === 'sh') for (const r of m.s) shots.set(r[0], { sp: r[8], t0: r[11] });
  if (m.t === 'sx' && shots.has(m.id)) {
    const { sp, t0 } = shots.get(m.id);
    shots.delete(m.id);
    if (m.hit && offset > -Infinity) hits.push(t + offset - (t0 + (m.dist / sp) * 1000));
  }
  if (m.t !== 's') return;
  offset = Math.max(offset, m.now - t);
  if (last) {
    gaps.push(t - last);
    steps.push(m.now - lastNow);
  }
  last = t;
  lastNow = m.now;
});
ws.on('error', (err) => {
  console.error(err.message);
  process.exit(1);
});
ws.on('open', () => {
  setInterval(() => {
    const sent = performance.now();
    ws.once('pong', () => pings.push(performance.now() - sent));
    ws.ping();
  }, 1000);
  setTimeout(report, Number(seconds) * 1000);
});

const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))];
const line = (name, list) => console.log(list.length
  ? `${name}: median ${at(list, 0.5).toFixed(0)}, p90 ${at(list, 0.9).toFixed(0)}, p99 ${at(list, 0.99).toFixed(0)}, worst ${Math.max(...list).toFixed(0)} ms (${list.length} samples)`
  : `${name}: no samples`);

function report() {
  line('snapshot arrives every (100 is on time)', gaps);
  line('server clock moves per snapshot (100 is on time)', steps);
  line('ping round trip', pings);
  line('hit message after the shot reached its target', hits);
  process.exit(0);
}
