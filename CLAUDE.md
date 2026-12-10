# Moonlet

## Always work in a worktree

Several Claude sessions work on this repo at once, all landing on `main`. Never edit files or commit in the main checkout (`~/Documents/coding/moonlet`). It stays on a clean `main` and is only used to land finished work.

1. Start every change in its own worktree: `git worktree add -b <branch> .worktrees/<branch> main`, then `ln -s ../../node_modules .worktrees/<branch>/node_modules`. Subagents get `isolation: "worktree"`. Run `tools/port` in the new worktree before starting any server (see Ports).
2. Commit on the branch. When it is done and verified, `git rebase main` in the worktree and verify again.
3. Land from the main checkout with `git merge --ff-only <branch>`. If the fast-forward fails because `main` moved, rebase and retry.
4. Push only when Addison says to: `main` is production, and iad0 deploys every push within about 10 seconds. Before every push, run `npm test` and the five-player browser replay locally on the exact commit you are pushing, and push only if both pass: `CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" sh tools/smoke` (about 15 seconds). A worktree whose `node_modules` is the shared symlink may lack new dev dependencies such as eslint; run `npm ci` in the worktree instead. Then `git push origin main`, never with force. GitHub's Game checks run the same tests after the push; check that run for the pushed SHA.
5. Remove the worktree and branch after landing (`git worktree remove .worktrees/<branch>`, `git branch -d <branch>`).

A subagent in an isolated worktree cannot run git in the main checkout, so the session that spawned it does step 3.

Before moving code between files (splitting `server.js`, `public/main.js` or `public/models.js` into modules), check with other busy moonlet sessions (`ListAgents`), because git cannot carry their in-flight hunks across a move.

## Ports

Every worktree owns a block of 10 ports that no other worktree has. `tools/port` prints the first one. It assigns the block the first time it runs in a worktree, keeps it in the untracked `.port` file at the worktree root, and prints the same number from then on, so the port is stable for the life of the worktree and frees itself when the worktree is removed.

- Start every server from a worktree on its own block: `npm run dev` already uses `tools/port`, and a plain server is `PORT=$(tools/port) node server.js`.
- Tests and tools that start several servers take the rest of the block: `node tools/test-rooms.js --port $(($(tools/port) + 1))`.
- Never pick a port by hand and never use another worktree's block. A subagent runs `tools/port` in its own worktree and uses that.
- 8787 is the default and production port and 8790 is the `main` server below. Neither is ever in a block.

## Local server

`.localhost/serve.sh` serves `main` on http://localhost:8790 and restarts when `main` moves, so Addison only sees work once it lands on `main`. `npm run dev` (`MOONLET_DEV=1`) rebuilds the client on every change instead of bundling once at startup.

Addison playtests on that server while other sessions work on this Mac, and a starved server shows up in the game as shots that register late or fly through things. Start every test server, headless browser and long script with `nice -n 19`. Simulations (`node server.js --ffa` and the other `--` modes) and the tools that spawn servers or browsers lower their own priority. `node tools/lag.js ws://127.0.0.1:8790/ws` measures how late a server is running; a healthy one sends hit messages about 30 ms after impact.

## Testing

`node tools/test-rooms.js --port $(($(tools/port) + 1))` runs the end to end test of private games (HTTP API, WebSocket rooms, limits, idle shutdown, the start screen in headless Chrome) against servers it starts itself, in about half a minute. Its checks run side by side in their own rooms, and on a Mac its headless Chrome draws on the real GPU; software rendering made the same run take over three minutes. Headless Chromium at full quality runs the game at a few frames a second, so time-based browser checks need `?lite`.

`node server.js --cards --classes all` proves every upgrade card in about two seconds: players join through the real message handlers on the simulator clock, every card is checked against its text, and every class is checked for cards it is offered that do nothing for it. It needs no server and does not depend on machine load or sleep; the same `--seed` (4242 by default) always prints the same numbers. `--only chain,frost` runs some cards, and `--survey 420` has bots play the full world holding Chain Spark and reports how often a first hit finds a second target.

`node server.js --threat --runs 100` measures how dangerous each event, the piloted UFO (`ufo`) and the piloted moon (`ascend`) are: 10 bots play 6 minutes, then the scenario starts, and it prints deaths and health bars lost by cause. `--only ufo,meteor` picks scenarios and `none` is plain fighting for comparison. It runs about 250 simulated seconds per real second, so split a full sweep across a few processes.

`node server.js --critters` measures how dangerous each critter type is: first one bot at human skill fights one critter 12 units away on open ground at levels 1, 5, 10 and 20 (`--runs` fights each, `--levels`, `--near`), then 10 bots play `--worlds` runs of `--minutes` in the full world, and it prints health bars and deaths each type causes, how fast it dies, the XP it pays and a summary ranked by threat. `--part fights` or `--part world` runs one half, `--only blob,golem` some types.

`node tools/sound-player/build.js` bundles a page that plays every effect in `public/audio.js` through the game's audio engine and prints its path to open. It opens from disk, so the recordings in `public/sounds` (CC0, sources in `sources.txt`) stay silent there; they load when the page is served over http, as the game is.

Judge world or model art from player height on several sides before landing it, not from one overhead capture. `node tools/model-view/shot.js hedgehog,sprayer` renders player models from six sides into one image, a row per class, with no server.

Sound effects are very short and start immediately: the first sound lands within a few milliseconds of the trigger, with no lead-in or slow attack, and most are over in well under half a second. Judge them in `tools/sound-player`, never by reading the code.

In-game text (banners, tips, prompts) is a few words that say what to do. No jokes in place of an explanation and no long, specific sentences.

## Production

https://moonlet.csroom.org runs on iad0, CS Room's primary host (`ssh root@iad0.csroom.org -p 54234`). nyc0 is retired.

- `moonlet.service` runs `/opt/moonlet/node/bin/node server.js` from `/opt/moonlet/app` as user `moonlet` on `127.0.0.1:8787`. Startup bundles the client into `build/`, the only writable path in the app.
- `moonlet-pull.timer` runs `/usr/local/bin/moonlet-pull` every 10 seconds: it fetches `origin/main`, and when it moved, hard resets to it, runs `npm ci --omit=dev` if `package-lock.json` changed, and restarts `moonlet`. Its output is in `journalctl -u moonlet-pull`.
- So every push to `main` is live within about 10 seconds, and each deploy restarts the server, which disconnects everyone playing.
- Caddy on iad0 proxies `moonlet.csroom.org` to port 8787. That site is a `caddy_extra_sites` entry in the csroom repo's `infra/inventory/hosts.yml`; a hand edit to the live Caddyfile is lost on the next Ansible run. The two systemd units and the pull script are hand installed on iad0 and are not in any repo.

https://moonlet.spotflop.org runs on a spotflop VM (`SPOTFLOP_VM`, with its token in `SPOTFLOP_TOKEN`, both repo secrets). After Game checks pass on a push to `main`, `.github/workflows/spotflop.yml` uploads the commit to `/app/releases/<sha>` and runs `tools/spotflop/deploy.sh`, which points `/app/current` at it and sends SIGHUP to `run.js`. `run.js` holds the port and starts the new release beside the old one, which keeps answering until the new one is listening, so no request fails during a deploy; players on the old world reconnect into the new one. A release that crashes on start is logged as `reload-failed` and the old one keeps serving. The VM's log is `/var/log/app.log`. When the VM is replaced, move the name with `PUT /v1/vms/<new id>/domains/moonlet.spotflop.org` and update both secrets.

For a freeze, read the game and deploy journals over the same time window. For example, for 12:50 PM Seattle time on December 9:

```sh
journalctl --utc -u moonlet -u moonlet-pull --since '2026-12-09 20:45 UTC' --until '2026-12-09 20:55 UTC'
```

Use the process ID and world seed to group records. An occupied world writes `world-health` once a minute with its player count, longest tick gap, longest simulation tick and memory use. A gap or tick of at least 500 ms writes `tick-stall` when the server can run again. `world-crash` precedes Node's fatal stack trace. A browser with a working socket can report a frame or message exception, graphics loss, or a long gap between frames or snapshots. `client-fault` records have a visitor number and, for exceptions in the bundle, the filename, line and column. Match these to the same build in `build/maps`. Client reports are rate limited and omit player names, room codes, URLs and error text. A killed or disconnected browser cannot guarantee a final report.

For a shell impact regression, run a local worktree with `TEST_CLASS=lobber npm run dev`. Join from two tabs and fire until a shell lands. Both tabs must keep drawing. Repeat with `TEST_CLASS=gloop` to exercise the other impact sound. `npm test` checks for undefined identifiers across the game and exercises frame recovery and the journal field limits. Set `CHROME` to a local Chrome executable and run `npm run test:multiplayer` to check both shell impacts, subsequent draws and keyboard input with four WebSocket clients and one browser. CI runs this on the minified production bundle, skipping only HTTP precompression. The smoke test has a 30 second deadline and uses at most two CPUs on Linux.
