# Bot evolution

Context for the bot learning work on the `evolve` branch. Written 2026-12-02 (PST).

## Goal

Make Moonlet's bots play much better. Addison wants a real machine learning approach, not hand tuned constants. The first step is neuroevolution on top of the existing scripted bot skills. If bots still feel scripted after that, the plan is to hand the network more control, and eventually full reinforcement learning.

## What exists

- `brain.js`: a small neural network in plain JS. 31 inputs, 16 tanh hidden units, 11 tanh outputs, 699 weights.
  - Inputs: own hp, level, tier, range, ability ready, swimming, diving, scripted resting flag, damage taken in the last 2 s. For the nearest foe: present, distance, hp, level gap, aiming at us, firing, range advantage, grudge, is the leader. Also nearest threat critter distance, players and critters nearby, distance to water and to the hot springs, event flags (hill, bounty on me, potato on me, meteor/erupt/swarm danger, moon, eclipse, flood) and reign stage.
  - Outputs: engage, farm and retreat preferences, fight distance scale, strafe lean, strafe switching rate, jump urge, dive urge, ability urge, charge shot chance, permission to wade into water.
- `server.js` hooks: each brain bot calls `botThink` every 0.25 s. The outputs adjust the scripted choices instead of replacing them: an output of 0 means "do what the scripted bot does". The mode is the argmax of the scripted choice (worth +1) plus the outputs, and each gate uses the scripted condition unless its urge passes ±0.5 (`BOT_URGE`). The low level skills stay scripted: pathing (`walk`), aim leading, dodging, firing, farm target choice, danger avoidance.
- The output layer starts at zero, so generation 0 plays almost exactly like the scripted bots, and evolution searches around them.
- Known built-in difference: a retreating brain bot flees from the nearest visible foe, not only from a bot that attacked it. That alone gives generation 0 an edge of about 1.2x over the scripted bots, so early gains in the log are partly this and not learning.
- Loading a brain: `BOT_BRAIN=path/to/brain.json node server.js`, or `--brain file`, gives every bot that brain, on the live server or in `--ffa`. With no brain, bots behave exactly as before (`node server.js --ffa 20 --runs 1 --seed 1` matches the pre-change table).
- `--lineup file|-` with `--json` runs mixed lobbies for `--ffa`; `tools/evolve.js` uses it.

## Training (`tools/evolve.js`)

- Method: OpenAI style evolution strategies. Antithetic Gaussian perturbations, centered rank fitness shaping, Adam with weight decay, σ 0.1, learning rate 0.02.
- Lobbies: 10 bots per match. 4 candidates, 3 copies of the current centre weights and 3 scripted bots, seats shuffled, so candidates can't win just by exploiting copies of themselves. Every candidate in a generation plays the same seeds, and the seeds change each generation.
- Fitness per candidate, averaged over seeds: (final score + score earned) / 2 divided by the average of the non-candidate bots in the same match, plus 0.05 × (knockouts − their average), minus 0.05 × (deaths − their average), plus 0.5 × (alive share − their average).
- Workers: each match is a `node server.js --ffa` child process, 8 at a time. 8 jobs gave about 3.7x over 1 (GC threads and the efficiency cores limit scaling). RAM is irrelevant (about 100 MB per match); cores are what matter.
- Checks: every 5 generations, 24 matches of 5 centre-weight bots against 5 scripted bots on fixed seeds. `best.json` is only rewritten when the check improves.
- Files in `tools/brains/`: `state.json` (weights and Adam state, written each generation, so the run resumes), `center.json`, `best.json`, `log.jsonl` (one line per generation with `fitMean`/`fitMax`/`centerVsBaseline`, plus `check` lines).

## Commands

```
node tools/evolve.js run --gens 400 --pop 48 --seeds 4 --minutes 8
node tools/evolve.js eval --brain tools/brains/best.json --matches 128 --minutes 10
node tools/evolve.js eval --brain a.json --vs b.json --matches 64 --minutes 10
```

`run` resumes from `tools/brains/state.json` if it exists. Ctrl-C at any time loses at most one generation. Delete `tools/brains/` to start fresh. `eval` plays 5 v 5 and reports how often A out-scores B and how often A has the top scorer (95% Wilson intervals), the score ratio (95% t interval), and knockouts and deaths per bot.

## The first run (stopped)

- Ran 2026-12-02 20:46 to 21:00 PST on Addison's Mac with the `run` command above, then stopped on purpose: training moves to another computer.
- `tools/brains/` holds its final state (15 generations done, 0 to 14). Running the same `run` command in this directory resumes from it. Delete `tools/brains/` first to start fresh instead.
- The branch was merged with `main` first, so it trains on the current game, including the black hole and giant events and the new cards.
- About 55 s per generation on the Mac while class balance sims shared the CPU, so a full 400 generations would take roughly 6 to 7 hours there; scale by core count on another machine.
- Checks, as the centre brain's score relative to the scripted bots (95% CI):

| Check (generation) | Score ratio | Win rate |
|---|---|---|
| 0 | 1.20 (1.03 to 1.40) | 0.71 |
| 5 | 1.27 (1.09 to 1.48) | 0.75 |
| 10 | 1.12 (1.00 to 1.26) | 0.58 |
| 15 | 1.28 (1.13 to 1.44) | 0.79 |

  These are within noise of the built-in 1.2x edge; real learning should show as a sustained rise in later checks.

## When the run finishes

1. Confirm on fresh seeds: `node tools/evolve.js eval --brain tools/brains/best.json --matches 128 --minutes 10`.
2. Rerun the class balance suite (branch `balance`) with the evolved bots, since smarter pilots change which classes look strong.
3. To ship, merge to `main` and set `BOT_BRAIN` for the live service on iad0 (`/etc/systemd/system/moonlet.service`). Pushing `main` redeploys the live server automatically within a minute, so only do it when Addison says to reload.

## Next steps (proposed, not started)

1. Give the network more of the game: let it pick its own target, steer its own movement direction and adjust its aim lead, with a radar of the 8 nearest entities as input. Same ES setup, roughly 4,000 to 6,000 weights.
2. If bots still feel scripted, move to full reinforcement learning (PPO in Python with PyTorch, the Node simulator as a step-by-step environment, the network outputting raw controls). Costs: tens of millions of decisions of training (days of CPU on this Mac, or a rented GPU box), a rebuild of the simulator interface, and careful reward design to avoid degenerate exploits. Early versions would play worse than the scripted bots.
