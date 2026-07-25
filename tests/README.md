# Tests

Two plain Node scripts, no test framework and no dependencies. The package is
`"type": "module"`, so they run directly:

```sh
node tests/smoke.mjs        # does a full bot-vs-bot game run without crashing?
node tests/rules-check.mjs  # are the specific rules from the plan correct yet?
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

## `tests/manual/`

Superseded ad-hoc Playwright and debugging scripts from the bridge-action work
(May 2026), plus their screenshots. **They are not maintained**, are not part of
any suite, and several no longer match the current code. Kept only as reference
for how the browser was driven; delete freely.
