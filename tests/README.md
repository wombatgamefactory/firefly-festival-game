# Tests

Plain Node scripts, no test framework and no dependencies. The package is
`"type": "module"`, so they run directly:

```sh
node tests/smoke.mjs        # does a full bot-vs-bot game run without crashing?
node tests/rules-check.mjs  # are the specific rules from the plan correct yet?
node tests/goals-check.mjs  # are the goal cards well-formed and judged correctly?
node tests/rules-audit.mjs  # are the 25 July 2026 rules rulings implemented?
```

Both are engine-only — no browser, no DOM, no Playwright. They import
`src/engine/*.js` directly, so they run in about a second and can be used after
every change.

---

## `smoke.mjs` — does the engine survive a whole game?

Plays a full game with every player driven by `src/bots/randomBot.js`, looping
turns until `gameState.gameOver` or a hard turn cap (default 500, to catch
non-termination).

Exceptions are **counted, not fatal**. Every action attempt is tallied by type
and the run ends with a table of attempts / successes / failures plus the
distinct error messages seen, so a human can tell at a glance whether a change
made things better or worse. It also prints the final scores, the game-over
reason and the turn count.

Then it asserts, and exits non-zero if any of these fail:

- the game reached `gameOver` without hitting the turn cap
- `gameOverReason` is set
- every player has a finite numeric score
- no player has negative coins

Options:

| Flag | Default | Meaning |
|---|---|---|
| `--seed=N` | `20260725` | Seeds `Math.random`, so the island deal and every bot choice are reproducible. `--seed=random` for a fresh run each time. |
| `--players=N` | `2` | 2–3 use the 12-island board, 4+ the 18-island board. |
| `--turns=N` | `500` | Hard turn cap. |
| `--actions=N` | `12` | Cap on action attempts per turn (stops a turn spinning on repeated failures). |
| `--skip=type,type` | none | Suppress action types. `--skip=completePublicGoal` is the useful one — see below. |
| `--verbose` | off | Print each exception as it happens. |

Two things the harness has to fill in because the bot does not:

- **Bridge cells.** `getValidActions()` returns only a `connectionId`, so the
  harness builds bridges with an empty cell list. Bridge cost is 1 token and 1
  coin *per cell*, so smoke-test bridges are free. The script measures crashes,
  not economy — do not read the coin totals as a balance signal.
- **Move-3 paths.** The bot proposes `{ type: 'move3' }` with no path; the
  harness picks a one-hop path, preferring a hop that has a real bridge.

The harness also pokes `takeCrowGoal` and `spendLuckyFish` occasionally, because
`getValidActions()` never proposes them and they would otherwise get no coverage.

**Known caveat:** goal conditions are not enforced yet (plan Phase 4 —
`completePublicGoal()` awards VP with no checking), so bots claim goals every
turn and the game ends after roughly 10 turns via the "all public goals
completed" condition. Run `--skip=completePublicGoal` for a longer game that
spends more time on bridges, pagodas and festivals. Once conditions are
enforced, the default run will get longer on its own.

---

## `rules-check.mjs` — is each known defect fixed yet?

Targeted checks against the "Critical Defects" in `IMPLEMENTATION_PLAN.md`
section 2. Each check builds a small state by hand-mutating a fresh
`createGame()` result, exercises one rule, and prints `PASS` or `FAIL` with a
short label. **Nothing aborts the run** — the file is a live progress report,
so a red line is a legitimate result, not a broken test.

| Check | Rule |
|---|---|
| D1a | `holdFestival` on an island with a bridge attached does not throw |
| D1b | `move3` along a one-bridge path does not throw |
| D2 | A festival scores only bridges touching the festival island, not the player's bridges elsewhere |
| D3 | A player owning pagoda floors but no worker on the festival island still scores for those floors |
| D5 | The longest-chain bonus is actually applied by `calculateFinalScores()` (score compared before/after) |
| D6 | On an island where two players are tied on pieces, both may hold the festival |
| D7 | Worker caps are enforced — moving onto a full island is rejected, and rejected for the *cap* reason rather than by an unrelated crash |
| D12 | Game end completes the round, so all players have had equal turns before `gameOver` is set |

Options: `--strict` exits 1 if anything failed (for CI); `--verbose` prints
stack traces.

Notes on how the checks are written:

- Island ids and connections are looked up from the live board rather than
  hard-coded, because the map in `boards.js` is still being edited.
- D12 is written behaviourally (trigger the end on the start player's turn, then
  check `gameOver` only flips once play returns to the start player), so it does
  not care what the new flag ends up being called.
- D7 asserts both that the move is rejected *and* that the rejection mentions
  the cap, so an unrelated exception cannot make it pass by accident.

The suite was validated by running it against the last commit before the current
round of engine fixes: all 8 checks failed there, each for the reason documented
in the plan.

---

## `rules-audit.mjs` — are the 25 July 2026 rulings implemented?

The permanent regression harness for the 19 rules changes agreed on 25 July
2026: Dean's rulings **R1–R9** plus the plain bugs **B1–B10** in
`Firefly Festival Rules - Dev Handoff.md` §5–§8. 26 checks, one PASS/FAIL line
each, and a final `N/M checks passed` tally.

Unlike `rules-check.mjs`, this one **exits non-zero whenever anything fails** —
it is meant to end up permanently green and stay that way, so a red line is a
regression rather than a progress report. `--verbose` prints stack traces.

| Check | Rule |
|---|---|
| R1a / R1b | Lucky Fish prices are per player (3/5/7); a festival returns fish *and* resets `fishPlaced` for everyone with a worker there |
| R2a–R2e | Crow: 4+ VP to take, 4 VP charged on *every* take, 2 coins at the start of each of your *later* turns, −10 VP at game end, and no 12-coin buyback |
| R3 | Move 3: an own-bridge run of any length is one free movement; one opponent bridge is one movement costing 1 coin to its owner; a route that mixes the two in a single movement is rejected |
| R4 | A public goal awards the card's VP and nothing else — no reward tiles |
| R5 | The game ends at the end of the turn the trigger fired on, not a round later |
| R6 | 12 pagoda floors per player (placed until the engine refuses, then counted) |
| R7a / R7b | A water-reward worker is owed to one of the two islands the new bridge connects; a Crow / private-goal / medium-pagoda recruit is owed to a start island |
| R8 | Each island tile pays the pagoda reward printed on its art (1c / 2c / recruit 2 / draw a private goal / 3c / 4c) |
| B1 / R9 | Minimum pagoda height for a festival comes from the tile: Small 1, Medium 3, Large 5 |
| B2 | Distinct bridges touching the island must be ≥ the pagoda's height, all owners counted |
| B3 | The firefly bonus counts workers on the festival island itself as well as on directly connected islands |
| B4 | Pagodas can never be built on a start island, and `getValidActions()` never offers one |
| B5 | Sōrin supply is 6/8/10/12/15 for 2/3/4/5/6 players |
| B6 | A 2–3 player game deals Small 4 / Medium 3 / Large 3 |
| B7 | Both boards score a 10-island chain at 20 and a 12-island chain at 30 |
| B8 | A Lucky Fish may buy any of the four main actions, Move 3 included |
| B9a / B9b | A VP tie at game end is broken by coins; `calculateFinalScores()` records the chain/Crow detail the end screen shows |
| B10a / B10b | Up to 3 bridges may share a connection, a 4th is rejected, and the connection keeps being offered until it is full |

How the checks are written, and why:

- **Behavioural, never constant-asserting.** Every check drives the real engine
  functions and asserts on the resulting state. `assert(CROW.endGamePenalty === 10)`
  would pass while `calculateFinalScores()` quietly ignored the constant, which
  is the exact shape of most of these bugs — so R2d holds a festival-free game to
  final scoring and measures the VP the Crow holder actually loses. The single
  exception is R2e, an export that must no longer exist and has no behaviour left.
- **Topology is looked up, not hard-coded.** Islands, connections and multi-island
  paths are found by searching the live board, and checks that need a high-degree
  island (B1's Large case needs five distinct bridges) fall back from the
  12-island board to the 18-island one automatically.
- **`turnState` is never replaced wholesale.** `beginTurn()` clears only
  `mainActionDone` / `sideActionDone`, so a missing pending-action field (R7's
  `pendingStartIslandRecruit`, `pendingBridgeRecruit`) shows up as a failure
  instead of being papered over by a turn state the harness invented.
- **B9a has no engine-side ranking to call.** The final ordering lives in
  `renderEndScreen()`, so the check imports `src/ui/board-render.js`, renders into
  a stub container and reads the order out of the HTML. It will use an engine
  helper instead (`getFinalRankings` / `getFinalStandings` / `rankPlayers`) the
  moment one is exported.

The suite was validated by running it against `git archive HEAD` — the last
commit before this round of rules work — where **all 26 checks failed**, each
for the reason named in the contract.

Note that R5 deliberately **reverses** `rules-check.mjs`'s D12: the game now ends
at the end of the triggering player's turn rather than completing the round, so
those two checks can never be green at the same time. D12 is the stale one.

---

## `goals-check.mjs` — are the goal cards sane?

Structural checks over the 50 private goal cards (unique ids, real VP, every
`condition.metric` implemented, JSON round-trip safe), targeted positive and
negative cases for the hard graph/geometry cards, the event-flag contract
between `game.js` and `goal-conditions.js`, and dealing for 2–6 players. The
invariant it exists to protect: **no card may be claimable on a fresh board.**
Exits non-zero on any failure.

---

## `tests/manual/`

Superseded ad-hoc Playwright and debugging scripts from the bridge-action work
(May 2026), plus their screenshots. **They are not maintained**, are not part of
any suite, and several no longer match the current code. Kept only as reference
for how the browser was driven; delete freely.
