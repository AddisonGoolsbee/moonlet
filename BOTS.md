# Bots

Every bot is a small neural network (a "brain") driving a body. There is no scripted bot logic left in the server. The last commit that still has the old script is tagged `coach`.

## How a bot works

Up to five times a second (each tier has its own pace) the body builds 315 numbers describing what the bot can sense: its own stats, class and cooldowns, the three nearest players (with their class and whether they hurt it recently; during the giant event the giant is always first, however far away), two dangerous critters (during the lava golem event the golem is always first, however far away), the four most worthwhile things to harvest, the next shot about to hit it, nearby water, springs, hazards and the running event. The brain (`brain.js`, 315 inputs, two hidden layers of 192 and 128, 90,278 weights) answers with one choice on each of six heads:

| Head | Choices |
|---|---|
| move | stand still, or one of 16 directions relative to the nearest player or best harvest |
| target | nobody, one of the 3 players, one of the 2 critters, one of the 4 harvests |
| fire | hold, fire, fire half charged, fire fully charged |
| jump | no, yes |
| act | no, use the class ability |
| dive | no, yes |

Choices that are impossible right now (no such target, ability on cooldown) are masked out. The body carries the choice out every tick until the next decision.

Hand-written pieces that remain, all in the body: walking around obstacles, never stepping into lava or a hazard zone, jump and dive physics, the gun sight (lead and arc needed to hit the chosen target), holding the Gatling trigger to spin up whenever the target is in range, where a grapple lands (the farthest safe ground along the direction the brain chose to move), boarding the ship or moon when possible, walking toward the giant or the lava golem until it is in range (and never harvesting) during those events, walking into reach of the Moon (boss or player Moon) unless below half health and shooting it whenever it is in reach, and random card and evolution picks.

Cost on the server: a full game of ten bots plus the whole world simulates 79 times faster than real time on one core, so it needs about 1.3% of a core, and the process holds 80 MB. With nobody connected the server sits at 0.1% of a core.

## Difficulty tiers

A tier is a brain file plus handicaps (`BOT_TIERS` in `server.js`): aim error in degrees, the share of incoming shots it notices, how often it thinks, sharpness (above 1 it sticks to its favourite choice, below 1 it wanders), and how far it misjudges the lead on a moving target and the length of a lob (rookie 80% and 30%, regular 50% and 20%, veteran 25% and 10%, ace exact). Handicaps alone cannot make the strong brain weak, so the weaker tiers use earlier brains.

| Tier | Brain | Aim error | Notices | Thinks every | Sharpness | Duels won against the old script | Score | Knockouts per 10 min | Deaths per 10 min |
|---|---|---|---|---|---|---|---|---|---|
| rookie | `brains/basic.json` | 11° | 10% | 400 ms | 1 | 27% | 2,984 | 1.6 | 8.3 |
| regular | `brains/basic.json` | 8° | 30% | 200 ms | 2 | 42% | 5,653 | 3.5 | 6.4 |
| veteran | `brains/veteran.json` | 6° | 45% | 250 ms | 1 | 70% | 13,113 | 3.6 | 2.5 |
| ace | `brains/ace.json` | 3.5° | 70% | 200 ms | 1 | 87% | 17,827 | 8.5 | 1.9 |
| the old script, for reference | | 8° | 30% | | | 50% | 5,015 | 2.8 | 7.1 |

Measured on 2026-12-03 in 142 lobbies of 10 minutes seated with the default mix of the time (4 rookies, 3 regulars, 1 veteran, 1 ace) plus one old scripted bot, and about 1,700 mirror duels per tier (same class and level on each side) against the old scripted bot at its live settings. The regular tier is the closest match to the bots the game had before.

The brains were trained before the balance round that replaced Ghost and Bulwark with Skywire and Stasis. Re-measured on that game on 2026-12-03 (44 lobbies of 10 minutes, 440 mirror duels per tier against the regular tier), the order holds: rookie wins 31% of duels against regular, veteran 78%, ace 91%, and lobby scores are 2,670, 6,023, 13,135 and 18,359. With equal handicaps the ace wins 88% of duels against the basic brain, and no class falls below 70%.

The scores above are the separate tally the game kept until 2026-12-07: xp earned, halved on a knockout and multiplied for the crown holder. Score is now a player's total xp (the xp behind its level plus the xp into it), so a knockout that halves the level cuts it by much more than half. `--ffa`, `train.js eval` and `train.js tiers` print that, and the numbers above cannot be compared with new runs.

- `basic` is the old script distilled into a network by imitation.
- `veteran` is an early self-play snapshot.
- `ace` is the self-play brain after 600 more iterations (259 million decisions) with the fight and fairness rewards.

The public lobby is filled from `BOT_MIX`, a comma separated list of tier names (default `rookie,regular,veteran,regular`): the nine bot seats hold 3 rookies, 4 regulars and 2 veterans, and no ace. Bots always hold the first seats of the list, so as people join and bots leave the shares hold, and any lobby with three or more bots has one of each tier. Within a tier the lowest scorer leaves first. A shorter list repeats. Private games ignore `BOT_MIX` and take the mix from their Bot difficulty slider (`BOT_DIFFICULTY` in `shared/rooms.js`): Easiest is all rookies, Easy leans to rookies, Normal is the public default, Hard leans to veterans, and only Hardest seats aces. `BOT_BRAINS` points at a different brains folder.

## Simulators

`--duel`, `--matrix`, `--gap`, `--ffa` and `--arena` (the `tools/arena.js` balance suite) play every bot with one brain: `basic` by default, or `--brain ace`, `--brain veteran`, or a path to a file. Use `basic` for class balance. It finishes fights the way the old script did (2% to 20% of duels time out). The ace often does not: between two aces, 78% of Comet against Gatling duels at level 20 and 93% of Gatling mirror duels at level 24 run out the clock.

Balance runs also take a handicap: `--skill` on `--duel` and `--matrix`, `--skills` on `tools/arena.js` and `tools/optimize.js` (`SKILLS` in `sim/cli.js`). `sharp` is the bots' own aim (3° error, exact lead on a moving target). `human` has 8° error, a lead that is off by up to half and a lob that lands up to 20% long or short. `rookie` is worse again. The arena and the optimizer default to `human`, because slow shots only looked balanced with exact lead: on 2026-12-08, before that day's rebalance, Lobber won 42% of its duels at `sharp`, 38% at `human` and 34% at `rookie`. The `human` numbers are a guess at a person's aim, not a measurement.

`tools/combos.js` measures every card on every class against the same class without it. `duel` plays mirror duels where one side holds the card for certain. A duel cannot show what a card does against a crowd (Splitter's shots skip the target that set them off), so `ffa` puts four of the class among wild critters for two minutes, two of them holding the card.

In the `ideal` setups a Shepherd starts with 6 raised critters, not the 20 it can hold. On top of what the brain chooses, a Comet bot dashes when a shot it noticed is a quarter of a second away, because the brains were trained before the dash let shots pass through. The brains also rarely use abilities, so the body plays the jumpers the way people do: a dash bot dashes through the player or critter it is fighting once the dash reaches it, and a stomp bot jumps when it can land on its target and steers onto it in the air. Without this, Bruiser, Comet and Pogo only looked balanced because bots could jump straight out of water and stomp from the pop at the end of a dive (fixed 2026-12-13).

## Training

`tools/train.js` runs PPO self-play over pools of simulator workers (`server.js --worker`), on this machine and on others over ssh.

```
node tools/train.js run --base brains/basic.json --from brains/ace.json --dir runs/next --pools local:48,otherhost:40 --lr 0.0003 --entropy 0.002
node tools/train.js eval --a runs/next/latest.json --b brains/basic.json --games 12 --minutes 8
node tools/train.js tiers --tiers weak:11:0.1:0.4:1:brains/basic.json,strong:3.5:0.7:0.2:1:brains/ace.json --mix weak,weak,strong --base weak --games 12
```

- Workers play free-for-all lobbies (6 learners, 2 past snapshots, 2 base brains) and duels across all 19 classes and levels 1 to 30. Each bot gets random handicaps, which it is told, so one brain plays well at any setting.
- The base brain is a fixed yardstick. Every 10 iterations a check reports duels and free-for-all against it, and how often the brain's duels against itself time out.
- Rewards (`REWARD` in `server.js`): experience gained, damage dealt (1 per full health bar) and taken (0.5), 3 for a knockout, 1.5 plus 0.25 per lost level for dying, 5 for a duel that times out. Hurting a much weaker player who has not hurt the bot first pays nothing and is docked.
- A remote pool needs the repo at `--remote-dir` on that host and passwordless ssh.

## How the brains were made

1. Imitation: the network played while the old script labelled what it would have done in the same spot. About 30 million decisions, 9 minutes on 142 cores. Result: 41% to 45% of mirror duels against the script.
2. Self-play from that brain. It passed the script within minutes: 81% of duels and 3.9 times the free-for-all score after 55 million decisions.
3. Reward changes for behaviour: fights were made to pay (the first strong brain almost never finished a fight against its equal), then picking on weak players was made not to.

## Known gaps

- Two aces still stall many high level duels. A hurt ace retreats, heals and comes back, and a retreating shooter outranges a chaser, so equals rarely finish each other. Raising the cost of a timeout cut self-play timeouts from 97% to about 25% overall but not at high levels.
- Dash and stomp classes are the ace's weakest (Comet, Bruiser and Pogo won 59% to 64% against the script when the average was 81%), and it rarely uses abilities.
- No brain has trained on Skywire's grapple or Stasis's bubble. They use both (the ability inputs and outputs are shared with the classes they replaced) but have not learned when it pays.
- Card and evolution picks are random.
- One input is the share of the lobby ranked above the bot. The brains learned it when score was a separate tally. Score is now total xp, so the input is still 0 to 1, but a knocked out bot falls further down the order than it did in training.
