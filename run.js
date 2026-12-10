// Holds the port and runs the game in a worker. SIGHUP starts a worker from
// whatever MOONLET_CURRENT points at now and retires the old one only once the
// new one is listening, so a deploy never leaves the port unanswered. Give each
// release its own directory: a worker serves files from its own.
import cluster from 'node:cluster';
import fs from 'node:fs';
import path from 'node:path';

const CURRENT = process.env.MOONLET_CURRENT || import.meta.dirname;
let serving = null;

function start() {
  const dir = fs.realpathSync(CURRENT);
  cluster.setupPrimary({ exec: path.join(dir, 'server.js'), cwd: dir, execArgv: process.execArgv });
  const worker = cluster.fork();
  worker.once('listening', () => {
    const old = serving;
    serving = worker;
    console.log(JSON.stringify({ event: 'serving', at: new Date().toISOString(), dir, pid: worker.process.pid }));
    if (old) {
      old.disconnect();
      setTimeout(() => old.kill(), 1000).unref();
    }
  });
  worker.once('exit', (code) => {
    if (worker === serving || !serving) process.exit(code || 1);
    // A new release that dies before listening leaves the old one serving.
    if (!worker.exitedAfterDisconnect) console.log(JSON.stringify({ event: 'reload-failed', at: new Date().toISOString(), dir, code }));
  });
}

process.on('SIGHUP', start);
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    for (const worker of Object.values(cluster.workers)) worker.kill(signal);
    process.exit(0);
  });
}
start();
