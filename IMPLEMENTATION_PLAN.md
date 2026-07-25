# Firefly Festival — Implementation Plan

**Last refreshed:** 25 July 2026
**Supersedes:** `ACTIONS_IMPLEMENTATION_PLAN.md` (25 May 2026) — that document's "current state" section is now inaccurate; keep it only for the per-action UI code sketches, which are still useful reference.

**Objective:** Get from "Bridge action works" to "a full 2-player game can be played from setup to final scoring, with correct rules."

---

## 0. Progress Log

Append-only. Written so work can resume after an outage without re-deriving context.

### 25 July 2026 — session 1

- Plan rewritten against the actual code (the May plan had drifted badly).
- `goal_cards.csv` supplied by Dean — **Phase 4 unblocked for public goals**. Private goals remain unwritten.
- Phase 0 done: 18 ad-hoc `test_*` scripts and 4 debug PNGs moved to `tests/manual/`, stray `.tmp` file deleted, `.gitignore` extended. **Nothing committed yet** — the ~350 lines of uncommitted bridge work from the previous session is still uncommitted on `main`.
- Q1, Q2, Q3, Q4 resolved by decision (see §3). Q5, Q6, Q7 still open.
- Phase 1 + Phase 4 engine work dispatched in parallel across four agents on disjoint file sets: `game.js` defects / `rules.js`+`goal-conditions.js` / `ui/*` turn flow / `tests/` harness.

**Landed and independently verified:**

- ✅ **D1, D2, D3, D6, D7, D8** fixed in `game.js`. Verified with 13 independent assertions (not just the agent's own tests). D2 was worse than documented — a player with 6 bridges scored 21 VP at a festival where 6 was correct.
- ✅ **Public goal cards loaded** from `goal_cards.csv` into `rules.js`: 6 live groups × 6 cards, VP 3/4/5/7/9/11, deprecated groups excluded. `createPublicGoalStacks(rng)` now draws 4 of 6 groups and deals 4 distinct reward tiles. Verified with 21 independent assertions.
- ✅ **`src/engine/goal-conditions.js`** (new) — `checkGoalCondition()` / `describeProgress()` over six metrics with a generic `onIslands` modifier for the `N x2` cards.

- ✅ **Test harness** (new, `tests/`) — see `tests/README.md`:
  - `node tests/smoke.mjs` — seeded bot-vs-bot full game, per-action success/failure tally, asserts termination. Flags: `--seed`, `--players`, `--turns`, `--skip=<action>`, `--verbose`.
  - `node tests/rules-check.mjs` — one PASS/FAIL line per defect in §2. **Run this after every engine change.** Now **8/8**.
  - The harness was validated against the pre-session commit, where all 8 checks failed with the exact symptoms documented in §2 — so it detects defects rather than passing vacuously.
  - ⚠️ `smoke.mjs` carries a now-stale comment near line 142 saying bot bridges are free, and passes `[]` rather than `action.cells`. Harmless (the engine computes cells itself) but should be tidied.

**All 14 defects in §2 are now fixed.** D9 and D13 were materially worse than first diagnosed — see their entries.

**⚠️ EVERYTHING THIS SESSION IS UNCOMMITTED.** `src/engine/game.js` alone went 934 → 1319 lines across four agents. One agent ran `git checkout -- src/engine/game.js` while building a baseline and reverted the entire session's engine work; it restored the file byte-for-byte from a scratch copy and re-verified 8/8, but the repo is one stray command from losing ~500 lines. **Committing needs Dean's go-ahead — ask first thing.** A safety copy of `src/`, `tests/`, `style.css`, `index.html`, the plan and the CSV sits in the session scratchpad under `backup-src-<HHMM>/`, but that is session-scoped and will not survive indefinitely.

**Economy re-baselined.** Making bot bridges cost real money (D9/Task 3 above) shifted the numbers materially — 5 seeds × {2,3} players, identical bot code:

| metric | before | after |
|---|---|---|
| turns / game | 45.8 | 48.5 |
| bridges built | 13.3 | 13.8 |
| **coins per player at end** | **26.0** | **17.3 (−33%)** |
| total VP per game | 280 | 337 (+20%) |

Bridge *count* barely moves — it is capped by topology (19 connections, one bridge offered per connection), not by money. VP rose because free bridges had empty cell lists and therefore **never collected water bonuses**; costed bridges now land on the 5VP/7VP/$2/W/PG tiles. Coins falling by a third is the real economy signal.

---

### 25 July 2026 — session 2 — COMPLETE

**All 50 private goal cards are live and gated.** `rules.js` 268 → 497 lines, `goal-conditions.js` 152 → 649. No card is claimable on a fresh board; none are auto-allowed; zero marked unimplemented. VP range 3–10, 361 total across the deck. 7 event-triggered cards read `player.eventFlags` and are false until the moment actually happens.

**🔴 Bug caught in verification: card #18 "Starter Dominance" was claimable on turn 1 for a free 10 VP.** Setup gives every player 2 workers on each starter island, and the `workerMajority` metric counted ties as qualifying (mirroring the festival majority rule), so *every* player satisfied "have most meeples on both starter islands" before anyone moved. Fixed by reading "most" as strictly more for goal cards — see **Q15**, since the festival rule and the card wording genuinely differ. This is exactly the class of bug the "no card free at start" invariant exists to catch.

**New permanent test: `node tests/goals-check.mjs`** — 50-card structure, the hard graph/geometry cards built against real board topology (Corner to Corner, Small Walk, Monopolist, Lone Wolf's "exactly 1", Can I Come?'s starter exclusion), the event-flag contract, `dealPrivateGoals()` for 2–6 players, and the fresh-board invariant. **Run it alongside `rules-check.mjs` after any goal or setup change.**

Three agents were killed mid-task by server-side 529s this session; all work was recovered by inspecting actual file state rather than trusting the last reported message — in each case more had landed than the agent's final output suggested. The last one died during verification with all 50 cards already written, so the verification was done independently instead.

---

### 25 July 2026 — session 2 (dispatch log)

Dean answered Q7, Q12, Q13 (see §3). Two agents dispatched; **both were killed mid-task by server-side 529 errors** and resumed from transcript. State at the time of the interruption, verified directly rather than assumed:

| | |
|---|---|
| ✅ `BOARD_18` diagonals `I-L`/`J-M`/`L-P` removed | boards.js:99 |
| ✅ `sorinCapped` now unconditional — island closes on the festival, not on token availability | game.js:497 |
| ✅ `eventFlags` scaffolding + docs + per-player init | game.js |
| ✅ 2 of 8 event flags written | `twoWaterBonusesOneBridge`, `publicGoalsClaimed` |
| ✅ `goal-conditions.js` 152 → 649 lines — corner detection, adjacency, reachability, cycle detection, aligned chains, bridge orientation | the hard graph work |
| ⏳ 6 festival event flags | not yet set in `holdFestival()` |
| ⏳ 50 private goal cards | `rules.js` still holds the 20 placeholders |

Repo stayed green throughout: 8/8 and 5/5.

---

### 25 July 2026 — session 3 — RULES CONFORMANCE AUDIT AND FIX — COMPLETE

Dean supplied `Firefly Festival Rules - Dev Handoff.md` (root) — the first complete,
consolidated rules text, built from rulebook v9 + board v21 + the July spreadsheet and
CSVs. The whole engine was audited against it. **26 differences were found. Dean
adjudicated every contested one, and the handoff doc won all of them** — there was no
case where the code turned out to represent a newer intent worth keeping.

**The handoff doc is now the single source of truth for the rules.** `IMPLEMENTATION_PLAN.md`
section 3 below is superseded wherever it disagrees.

**9 rulings (R1–R9) + 10 unambiguous bugs (B1–B10) implemented.** Full spec, including
the exact identifier contract the agents worked to, is in the session scratchpad as
`RULES_FIX_CONTRACT.md`; the rulings are summarised here:

| R | Ruling | Reverses |
|---|---|---|
| R1 | Lucky Fish track is **per-player** 3/5/7 (`player.fishPlaced`), not a shared 3-slot table track | closes **Q5** |
| R2 | Crow: 4+ VP to take, **4 VP charged every take**, +2 coins at the start of each of your turns, −10 at game end. **12-coin buyback deleted** — it was never a rule | |
| R3 | Move 3: own-network run = 1 movement; each opponent bridge = its own movement, 1 coin. Mixed routes decompose strictly (own → rival → own = **3 movements**) | |
| R4 | **Public goal reward tiles are not a rule** — removed from engine, UI and bots | |
| R5 | Game ends **at the end of the turn the trigger fired on**, not after completing the round | **reverses D12** |
| R6 | **12** pagoda floors per player, not 20 | |
| R7 | **NEW RULE.** Water-reward worker → either island the new bridge connects. Every other recruit → either start island | needs adding to the rulebook |
| R10 | **NEW RULE, 26 Jul, amends R7.** The medium pagoda reward's 2 workers go straight onto **the island you built on, ignoring its worker cap**. The over-cap island is legal and **persists** — §5.3's end-of-turn limit governs movement only, so nobody may move ONTO it, but nothing evicts the workers already there | needs adding to the rulebook |
| R11 | **NEW RULE, 26 Jul, partly reverses R7.** Completing a private goal pays the card's **VP and nothing else** — the "+1 worker or 2 coins" bonus is removed from the design. The Crow bonus is now the only start-island recruit left | **delete §9.3** from the handoff doc and the board panel |
| R8 | Pagoda rewards are **per-tile**, read off the printed art (medium = recruit 2 / draw a private goal) | closes **Q6** |
| R9 | Minimum festival pagoda height is per-tile: 1 / 3 / 5 | |

Bugs fixed: **B1** min pagoda height and **B2** bridges ≥ height were *never checked* —
a festival on a bare island with no bridges scored fine; **B3** the firefly bonus omitted
workers on the festival island itself (the §6 worked example scored 4 instead of 10);
**B4** pagodas could be built on start islands (and paid the large-island reward, because
starter tiles have `size: null`); **B5** Sōrin was per board, not per player count;
**B6** the 2–3p island mix was S3/M5/L2; **B7** the 12-island chain table thresholds were
wrong; **B8** Move 3 was excluded as a Lucky Fish action; **B9** no coin tie-break and no
score breakdown; **B10** the 3-bridges-per-pair cap did not exist in either direction.

**Also fixed, found during the work and not in the original audit:**
- **No side-action gate in the engine.** `completePublicGoal`, `completePrivateGoal`,
  `takeCrowGoal` and `spendLuckyFish` all *set* `sideActionDone` but none *checked* it,
  so anything bypassing `getValidActions()` could claim two goals or spend three fish in
  one turn. Guard added to all four. It immediately caught the bots doing exactly that.
- **`validateWorkerPath()` picked the first bridge on a connection regardless of owner.**
  Tolerable when only one bridge per pair was reachable; with B10 allowing three and R3
  making ownership decide the toll, it made cost depend on `gameState.bridges` insertion
  order. Now the mover always uses their own bridge if one spans the connection.
- **The private-goal UI was still showing placeholders.** All 50 cards have carried real
  titles, text and machine-checkable conditions since session 2, but both the panel and
  the Goal Zone still rendered `Private Goal 22`, hid the requirement, hard-coded every
  row as met, and displayed a banner claiming the cards were unwritten and "always
  claimable". Now shows the real title, text, live progress and a READY / NOT YET badge,
  with the claim buttons disabled until the condition is genuinely met.

**Three harness defects fixed** (the suites were flattering the code):
- `smoke.mjs` **discarded the bots' `action.movements`** and substituted its own random
  adjacent-island hop, then counted the resulting rejections against the bots. It also
  fired the Crow and Lucky Fish pokes blind, ignoring the 4-VP entry requirement, the
  one-side-action rule and affordability — guaranteed failures every run, which made a
  clean run indistinguishable from a broken one.
- `rules-check.mjs` D1a/D2/D3/D6 built festivals on bare islands, which B1/B2 now forbid.
  Fixtures rebuilt and expected VP recalculated for B3.
- The new `rules-audit.mjs` tripped its own side-action gate in three checks.

**New permanent suite: `node tests/rules-audit.mjs`** — 26 behavioural checks, one per
ruling and bug. Validated as non-vacuous: **0/26 against the pre-session commit**, 26/26
now. Run it alongside the other three after any rules change.

**Final state — all four suites green, verified independently rather than from the
agents' self-reports:** `rules-audit` 26/26 · `rules-check` 8/8 · `goals-check` ALL PASS ·
`smoke` 5/5 with **0 failed actions out of ~1,770** across 6 seed/player-count configs.
App loads and plays in Chromium with **zero console errors**. Bots emit zero illegal
actions over 21,586 measured actions; heuristic still beats random 38–2 (2p) and 39–1 (4p).

**⚠️ Still uncommitted, as with sessions 1 and 2.** A safety copy of `src/`, `tests/`,
`style.css`, `index.html` and both planning docs is in the session scratchpad under
`backup-pre-rules-fix/`, but that is session-scoped.

**Open, for Dean:**
1. **Festivals are now rare** — roughly 2 per 60-turn game, because B1/B2 finally gate
   them. The Sōrin clock barely ticks, so games end almost entirely on "last pagoda floor
   placed". Worth a playtest: this is the intended rule, but it changes pacing a lot.
2. **~1 game in 200 reaches a dead board that can never end** — every non-starter island
   capped or at 5 floors, the rest unreachable, players out of coins and bridge tokens.
   No legal state-changing action exists, so no trigger can fire. An "all players pass ⇒
   game ends" trigger would close it. Needs a rules decision.
3. **R7 is not in any document yet** — it needs adding to the handoff doc and the rulebook.
4. `completePrivateGoal()` adds the VP *before* validating `rewardChoice`, so an invalid
   choice leaves the score raised. Pre-existing, out of scope, worth a follow-up.

---

## 1. Status Snapshot

Vanilla ES modules, no build step. `npm run dev` serves on :8080. Playwright available for browser tests.

**As of end of session 1 (25 July).** Line counts in brackets are start → now.

| Area | File | Lines | State |
|---|---|---|---|
| Board data | `src/engine/boards.js` | 253 → 261 | ✅ Both boards audited: every connection yields a bridge lane, both fully connected from each starter. 3 diagonal 18-island connections removed |
| Water bonuses | `src/engine/water-bonuses.js` | 134 | ✅ Complete |
| Rules constants | `src/engine/rules.js` | 224 → 497 | ✅ 36 public goal cards + all 50 private goal cards, from the CSVs |
| Goal conditions | `src/engine/goal-conditions.js` | new, 660 | ✅ ~30 metrics, island filters, graph/geometry (paths, loops, aligned chains, orientation), event flags |
| Core engine | `src/engine/game.js` | 934 → 1509 | ✅ All 14 known defects fixed; bridge geometry, atomicity, turn-state gating, pending-action flags |
| End-game scoring | `src/engine/scoring.js` | 89 → 110 | ✅ Now actually called; chain bonus table read correctly |
| Board render | `src/ui/board-render.js` | 1073 → 1942 | ✅ Legality, turn status, Move 3 targeting, Goal Zone with live progress bars, Lucky Fish track, Crow space |
| Orchestration | `src/ui/main.js` | 583 → 1605 | ✅ All 8 actions, End Turn, `finishTurn()`, recruit mode, pending-entitlement chaining |
| Setup screen | `src/ui/setup.js` | 182 | ✅ Working |
| Bots | `src/bots/*.js` | 191 → 646 | ✅ Rewritten; 0 failures over 72 games |
| Tests | `tests/` | new | ✅ `smoke.mjs` + `rules-check.mjs` + `goals-check.mjs` |

### What works today
Full turn loop: Bridge, Pagoda, Festival, Move 3, End Turn, undo, action legality, turn status, recruit-worker mode. Bot-vs-bot games run start to finish with correct scoring, chain bonuses, complete-the-round end game and final rankings. `node tests/rules-check.mjs` is **8/8**; `node tests/smoke.mjs` is **5/5** and terminates.

**All 8 actions are playable**, no `alert('not yet implemented')` remains, and 4- and 5-player games run on `BOARD_18` for the first time (the three diagonal connections were blocking them).

### What does not
- End screen shows raw VP only; no chain-length / bonus / penalty / tiebreaker breakdown.
- Bots can never take Crow or Lucky Fish — `getValidActions()` doesn't emit them, so bot games under-use two of the eight actions.
- Private goal card art (`images/private_goals_front.png`, an 8033×3722 grid) is not sliced or wired in.

---

## 2. Critical Defects

These are ordered by severity. Items marked 🔴 crash or silently corrupt scores; they must be fixed before any playtesting is meaningful.

**Status (end of session 1): all 14 fixed**, except D11 which is a decision awaiting Dean rather than a bug. Kept below as the record of what was wrong and why — **line numbers refer to pre-fix code and are no longer valid.**

Two were materially worse than first diagnosed once someone actually tested them: **D9** (bridges could cross, because `getValidActions()` supplied no cells at all — and those cell-less bridges were also free and collected no water bonuses) and **D13** (the same island could host unlimited festivals, which both bots discovered and exploited).

~~Residual: `holdFestival()` only sets `sorinCapped` when `sorinSupply > 0`.~~ **Closed 25 July** once Dean ruled on Q12 — the island is now closed by the festival happening, not by a token being available. Only the `sorinSupply--` stays guarded.

The field is still called `sorinCapped` deliberately: the UI and both bots read it, and adding a parallel `festivalHeld` would create exactly the kind of divergent duplicate that caused most of this session's worst bugs. Read it as "a festival was held here". One cosmetic consequence: with the supply exhausted the UI draws a ★ for a Sorin that was never physically placed — visible at most in the final round.

### ✅ D1 — `getConnection()` called with the wrong argument (2 sites) — FIXED

`getConnection(gameState, connectionId)` at [game.js:800](src/engine/game.js#L800) reads `gameState.board.connections`. Two callers pass `gameState.board` instead of `gameState`:

- [game.js:669](src/engine/game.js#L669) in `calculateFireflyBonus()`
- [game.js:699](src/engine/game.js#L699) in `validateWorkerPath()`

The guard clause returns `null`, then `conn.from` throws `TypeError`. **Consequence: Hold a Festival crashes as soon as any bridge touches the festival island, and Move 3 crashes on every call.** Both actions are unusable at the engine level regardless of UI work.

**Fix:** change both to `getConnection(gameState, bridge.connectionId)`.

### ✅ D2 — [FIXED] Festival scoring counts every bridge on the board

[game.js:286](src/engine/game.js#L286):
```js
const bridges = gameState.bridges.filter(b => b.ownerId === pidx);
```
This counts *all* of that player's bridges anywhere on the map, not just bridges touching the festival island. A player with 10 bridges scores `10 × islandVP` at every festival. On a large island that is 50 VP of pure noise per festival.

**Fix:** filter to bridges whose connection has `from === islandId || to === islandId`. `getIslandMajority()` at [game.js:637](src/engine/game.js#L637) already does this correctly — extract that into a shared `getBridgesOnIsland(gameState, islandId)` helper and use it in both places.

### ✅ D3 — [FIXED] Festival scoring skips players who have no workers on the island

[game.js:284](src/engine/game.js#L284) iterates `Object.keys(islandState.workers)`. The rules say *all* players score for their own bridges and pagoda floors on the festival island. A player with 3 pagoda floors but no worker currently scores nothing.

**Fix:** iterate `gameState.players` instead.

### ✅ D4 — [FIXED] `crowPenaltyPaid` is a `Set`, which does not survive undo

[game.js:109](src/engine/game.js#L109). The undo system snapshots via `JSON.parse(JSON.stringify(...))` at [main.js:404](src/ui/main.js#L404), which turns a `Set` into `{}`. After any undo, `.has()` and `.add()` throw.

**Fix:** make it an array; use `.includes()` / `.push()`.

### ✅ D5 — [FIXED] Longest chain bonus is never applied

`applyEndGameBonuses()` in [scoring.js:67](src/engine/scoring.js#L67) is fully written and never imported anywhere. `calculateFinalScores()` at [game.js:608](src/engine/game.js#L608) only applies the crow penalty, with a comment claiming the chain bonus is "calculated in scoring.js".

**Consequence:** the game's headline end-game bonus (up to 40 VP, plus +15 for the overall longest) is silently worth zero.

**Fix:** import and call `applyEndGameBonuses(gameState)` from `calculateFinalScores()`.

### ✅ D6 — [FIXED] Majority ties are rejected, but the rules say ties qualify

[game.js:653](src/engine/game.js#L653) uses strict `>` and returns a single `ownerId`. On a tie the first-iterated player wins and the tied player is refused the festival. The rules are explicit: *"Ties DO count — you don't need an absolute majority, provided no-one has more pieces than you."*

**Fix:** change `getIslandMajority()` to return `{ maxCount, leaders: [playerId, ...] }` and have `holdFestival()` / `getValidActions()` test `leaders.includes(player.id)`.

### ✅ D7 — [FIXED] `destIsland.workerCap` does not exist

[game.js:718](src/engine/game.js#L718) reads `workerCap` off a board island object, which only has `{ id, x, y, isStarter }`. It is `undefined`, so `count > undefined` is always `false` — **worker caps are never enforced**.

**Fix:** look up `ISLAND_SIZES[gameState.islands[id].tile.size].workerCap`. Note this must also count *all* players' workers, not just the mover's, if the cap is per-island rather than per-player — see Open Question Q3.

### ✅ D8 — [FIXED] Bridge cost can drive a player negative

[game.js:173-174](src/engine/game.js#L173-L174) deducts `cells.length` from both tokens and coins, but the only validation is `bridgeTokensRemaining <= 0`. A 4-cell bridge with 2 coins in hand leaves the player on −2 coins.

**Fix:** validate `bridgeTokensRemaining >= cells.length && coins >= cells.length` before mutating. See also Open Question Q1 — this cost rule is not in the rules document at all.

### ✅ D9 — [FIXED] `wouldBridgeCross()` always returns `false`

**The hole was real, and worse than the hypothesis below.** Bridges are one cell wide and axis-aligned on the same integer grid, so any geometric crossing *is* a shared cell — the existing cell-occupancy check in `buildBridge()` is the correct constraint. But `getValidActions()` supplied **no cells at all**, so there was nothing to collide with: on the 12-island board, `D-E` (column 6) and `B-H` (row 9) must share cell (6,9), and pre-fix the engine let a bot build **both, for zero coins**.

Fixed by moving bridge geometry into the engine — new exported `getBridgeLanes()` / `getBridgeCells()` — so `getValidActions()` emits real cells, filters connections with no free lane and ones the player can't afford, and `buildBridge()` computes cells itself when a caller passes none. A free bridge is no longer expressible from any entry point. `wouldBridgeCross()` is deleted rather than left as a stub that lies about what it does.

### ~~🟡 D9 (original hypothesis, kept for the record)~~

[game.js:623](src/engine/game.js#L623) is a stub. Bridges may cross freely, violating a core Hashiwokakero constraint. Partially mitigated in practice by the cell-occupancy check in `buildBridge()` ([game.js:148](src/engine/game.js#L148)), which prevents two bridges sharing a water cell — that actually blocks most crossings already, since crossing bridges must share a cell. **Verify this before writing geometric intersection code; the existing check may be sufficient.**

### ✅ D13 — [FIXED] The same island can host unlimited festivals (found 25 July)

`holdFestival()` never checks `islandState.pagoda.sorinCapped`. Verified directly: **one island hosted 6 consecutive festivals for 90 VP**, consuming the entire Sorin supply. Both bots discover this and farm a single large island; games end at ~14 turns and ~350 VP.

This collapses the design's central tension. Festival timing, the Sorin clock and the "wrecking ball" tactic are all meaningless if one island can be farmed indefinitely.

The rules place a Sorin "on top of the pagoda on the festival island (capping that pagoda)" but do not *explicitly* forbid a second festival there. **Decision taken: a Sorin-capped island cannot host another festival** — the Sorin is evidently the marker that the island's festival has happened, and unlimited repeats are plainly degenerate. Flagged in code as pending designer confirmation. **Raise with Dean.**

### ✅ D14 — [FIXED] `calculateFireflyBonus()` string-parses connection IDs

Prefilters with `bridge.connectionId.includes(festivalIslandId)` — the same fragile pattern removed elsewhere. Safe on the current boards only because every island id happens to be a unique substring; it will silently over-count the moment one id contains another (`S1` vs `S12`).

### ✅ D10 — [FIXED] "Free Pagoda Floor" reward adds a floor to supply instead of placing one

[game.js:410](src/engine/game.js#L410) does `player.pagodaFloorsRemaining++`, which hands back a floor rather than letting the player place one for free. Since floors are also the end-game trigger, this actively *delays* the game.

### ✅ D11 — [SETTLED by Dean, 25 July] Sorin caps a pagoda that may not exist

[game.js:307](src/engine/game.js#L307) sets `sorinCapped = true` unconditionally on festival resolution, even on an island with zero pagoda floors. Rules-wise this is probably right (the island is spent), but it should be a deliberate decision — flag for Dean.

### ✅ D12 — [FIXED] End of game does not complete the round

`checkEndGame()` sets `gameOver` immediately. The rules require *"Complete the current round so all players have taken equal turns."* Player order currently confers a real advantage at the buzzer.

**Fix:** set `gameState.endGameTriggered = true` + record the triggering player index; have `endTurn()` set `gameOver` once play returns to the start-player position.

---

## 3. Rules vs Code Divergences

Places where the code and the `firefly-festival` skill rules document disagree.

### Resolved by decision (25 July) — implemented, flagged for Dean to overturn if wrong

| # | Question | Decision | Rationale |
|---|---|---|---|
| Q1 | Do bridges cost 1 coin + 1 token **per water cell**? | **Keep the cost**, add an affordability check | It was added deliberately in commits `675b975` / `140c345`; the rules doc simply hasn't caught up. Long bridges costing more is a sensible economy. |
| Q2 | 4 public goal stacks or 8? | **6 live groups defined, 4 drawn per game** | The CSV has 8 groups with Infrastructure and "Ready to Go!" marked `Deprecated` → 6 live. The board has 4 slots. Drawing 4 of 6 also adds setup variety. |
| Q3 | Is the island worker cap per-player or total? | **Total across all players** | The rules refer to passing through "a full island", which only makes sense as shared capacity. |
| Q4 | Start on one starter island or both? | **Both** (2 workers each on S1 and S2) | Deliberate change in commit `da629dd`, and `STARTING_RESOURCES.workerOnBoard: 4` agrees. |

### Answered by Dean, 25 July (session 2)

| # | Ruling |
|---|---|
| **Q12** | **One festival per island — confirmed.** And *"after the festival, you also cannot add any more pagodas to the island."* This settles **D11 too**: the Sorin closes the island regardless of whether it had a pagoda. Residual hole closed — an island is now marked closed even when the Sorin supply is already empty. |
| **Q7** | **`Private-goals.csv` supplied — 50 real cards**, replacing the placeholders. Card art is a 8033×3722 grid at `images/private_goals_front.png` (slicing is a separate job, not yet done). |
| **Q13** | **Bridges are orthogonal only, never diagonal.** So `I-L`, `J-M` and `L-P` on `BOARD_18` are data errors and are being removed, with a full connectivity + bridge-lane audit of both boards. |

### Still open — need Dean

**Q15 — "most meeples" on a goal card vs the festival majority rule.** The engine's festival rule counts ties as qualifying (your ruling, and correct there). But cards #17 "Majority Rule" and #18 "Starter Dominance" say *"have **most** meeples"* — and since setup puts 2 workers of every colour on both starters, ties-qualify made #18 free for everyone on turn 1. Implemented as **strictly more than anyone else** for these two cards only. Confirm that's the intent, or the cards need rewording.


| # | Rules document says | Code does |
|---|---|---|
| Q5 | Lucky Fish track clears "until the next festival" | Only clears slots belonging to players who had a worker on the festival island ([game.js:323](src/engine/game.js#L323)) |
| Q6 | Pagoda coin reward "varies by island size" | Hard-coded 1 / 2 / 3 ([game.js:241](src/engine/game.js#L241)) — never confirmed |
| Q7 | Private goals dealt 2 per player | `goal_cards.csv` covers **public goals only**. Just 4 placeholder private goals exist ([rules.js:191](src/engine/rules.js#L191)) — a 3-player game exhausts the deck, and water-bonus `PG` tiles draw from an `availablePrivateGoals` array that `createGame()` never creates ([game.js:793](src/engine/game.js#L793)) |
| Q8 | — | Should the 6 public goal groups be drawn 4-of-6 randomly per game, or should 4 be fixed? (Implemented as random; trivial to pin.) |

The skill document should be updated to match wherever the code represents a newer design decision — right now the skill is the only written record of the rules and it is drifting.

### The goal card data

`goal_cards.csv` (root) is the source of truth for public goals. Six live groups × 6 difficulties, VP curve **3/4/5/7/9/11**:

| Group | Criteria | Thresholds |
|---|---|---|
| Architect | Build a bridge this length or longer | 2,3,4,5,6,7 |
| Diversity | Have workers on this many islands or more | 4,5,6,7,8,9 |
| Empire | Have a pagoda on this many islands or more | 2,3,4,5,6,7 |
| Merchant | Have this many coins or more | 8,10,12,14,16,18 |
| Hubs | Have this many bridges from 1 island | 2,3,4,`3 x2`,`4 x2`,5 |
| Tower | Have a pagoda floor of this height or higher | 2,3,`3 x2`,4,`4 x2`,5 |

`N x2` means the threshold must be met on **two different islands** simultaneously. Bridge "length" = `cells.length` on the bridge object.

---

## 4. Phased Plan

### Phase 0 — Repo hygiene ✅ mostly done (25 July)

- [x] Move the 18 ad-hoc `test_*.mjs` / `test_*.js` files and 4 debug PNGs to `tests/manual/`
- [x] Delete `src/ui/board-render.js.tmp.33700.3e4a7f2c9008`
- [x] Add to `.gitignore`: `test-results/`, `server.log`, `*.tmp.*`, `~$*`
- [ ] **Commit the uncommitted bridge work** (~350 lines) sitting on `main` — not done, needs Dean's go-ahead
- [ ] `large_map.png` is 19 MB and `small_map.png` 17 MB — confirm they are still needed in-repo (they appear to be source material for `extract_map.py`, already consumed into `boards.js`)

---

### Phase 1 — Make one full turn possible ✅ DONE (25 July)

- [x] **1.1 End Turn button** in `renderActionMenu()`, on its own row below a divider, with a live hint.
- [x] **1.2 Shared `finishTurn()`** in main.js; the bridge-confirm path now calls it too. Handles the `endTurn` action early in `onPlayerAction()`, ignores clicks during AI turns, and confirms before ending with the main action unused.
- [x] **1.3 Action legality** — `getActionUnavailableReason()` in board-render.js replaces the hard-coded `isAvailable`. Turn-phase enforcement plus cheap resource checks (fish + free track slot, private goals in hand, bridge tokens, pagoda floors). Everything disabled while an AI is on turn. Reason string surfaces in each button's `title`. `.ff-action-button.disabled` is now actually styled.
- [x] **1.4 / 1.5** D1, D2, D3, D6 fixed (plus D7, D8).
- [x] **Bonus: a real bug found in passing.** Pagoda and Festival could *never* be completed — the single-island selection fallback in `onPlayerAction()` was nested inside the bridge branch, so it was unreachable and clicking an island in pagoda mode did nothing. This was the actual reason those two actions appeared "90% wired but broken", and it was not in the original defect list.
- [x] **Turn status panel** — `renderLeftPanel()` leads with current player + Main/Side action Available/Used.

**Verified in-browser** (Playwright, headless Chromium): pagoda → main actions grey out → End Turn → AI plays → control returns with everything re-enabled; confirm dialog on unused main action; End Turn clears an active action-mode banner; bridge flow regression-tested unchanged. No console errors.

---

### Phase 2 — Correct scoring and game end ✅ engine done (25 July)

- [x] **2.1 D5** — `applyEndGameBonuses()` now called from `calculateFinalScores()`, guarded by a `finalScoresApplied` flag so it runs exactly once.
- [x] **2.2 D12** — `checkEndGame()` sets `endGameTriggered` / `endGameTriggeredBy`; `endTurn()` ends the game only when play returns to the triggering player. All three triggers use this path. `buildPagoda()` now calls `checkEndGame()` so the last-floor trigger is attributed to the player who placed it.
- [x] **2.3 D4** — `crowPenaltyPaid` is an array.
- [x] **2.4 D7 / 2.5 D8** — done in Phase 1.
- [ ] **2.6 End screen** — still shows raw VP only; needs chain length, chain bonus, crow penalty and the coin tiebreaker. **Not done** (blocked on `ui/*` agent traffic).

**🔴 Two serious scoring bugs found and fixed here that were NOT in the original defect list:**

1. **`getChainBonus()` returned the *first* matching row of an ascending table** — so a 12-island chain scored **5 VP instead of 40**. Every playtest that reached final scoring was scored wrong, in the direction of flattening the game's biggest strategic payoff.
2. **`islands[id].isStarter` was `undefined` on every non-starter island** (board data only sets the key on starters). `JSON.stringify` drops undefined keys, so the field silently vanished from state on every undo snapshot. Only truthiness checks read it, so nothing broke — but it was one refactor away from a real bug.

`getLongestChain()` itself was **already correct** (exhaustive backtracking over simple paths). It had two lesser flaws — `connectionId.split('-')` id parsing, and a multigraph that double-counted parallel bridges — both fixed. Verified independently against a Y-network where a greedy walk gives 5 and the true longest simple path is 6; the engine returns 6.

**Acceptance met:** `node tests/rules-check.mjs` is **8/8**. A full 2-bot game runs to Sorin exhaustion scoring 140 / 103, against the rules doc's "typical games finish around 150 VP".

---

### Phase 3 — The remaining action UIs (~1 day)

Order chosen by dependency and by how much each unblocks. The old plan's code sketches for these are still broadly valid — see `ACTIONS_IMPLEMENTATION_PLAN.md` sections "Action 3", "Action 7", "Action 8", and "Shared Infrastructure: Recruit Workers Mode".

- [x] **3.1 Shared recruit-worker mode** ✅ — `startRecruitMode(count, onComplete)` in main.js, also exposed as `window.fireflyUI.startRecruitMode` so Crow / Private Goal / the `recruit2` tile can call it. Enforces the shared worker cap (all players counted), highlights only legal islands, has a "Skip remaining" escape, and completes immediately rather than deadlocking when supply is short. It is the natural consumer of the engine's new `turnState.pendingRecruit` flag.
- [x] **3.2 Move 3** ✅ — Dijkstra (not BFS — tolls make hop count the wrong metric) over the bridge network. Destinations show `FREE` / `1 COIN` / `FULL (n)` / `CAN'T AFFORD`. Queue panel with `N/3 used`, running coin total, Confirm / Undo last / Cancel. **Preview, not optimistic apply** — `move3()` applies everything at once, so the UI shows `+1`/`−2` delta badges and only mutates on confirm, matching the bridge dialog. Full islands remain valid intermediate nodes but invalid destinations (pass-through-not-stop, verified live).
- [x] **3.3 Crow** ✅ — bonus choice, −4 VP first time only, steal, holder indicator, and the 12-coin return (which correctly does *not* consume the side action). Confirm dialog states the real arithmetic.
- [x] **3.4 Lucky Fish** ✅ — 3/5/7 track with costs and occupants, then chains into Bridge/Pagoda/Festival. **The legality bypass was solved cleanly:** rather than weakening `getActionUnavailableReason()`, a pure `pendingEntitlementFor(turnState, actionType)` returns the name of the engine-set flag permitting one specific extra action. The hole is opened only by state the engine wrote after the player paid, is scoped to a single action id, and closes three ways (consumed on use, cleared by `endTurn()`, survives the undo round-trip).
- [x] **3.5 Goal Zone UI** ✅ — 4 stacks with group name, card text, threshold label, VP, reward-tile chip, cards remaining, READY/NOT YET badge, and a **live progress bar** from `describeProgress()` ("3 / 4 islands with workers"; "1 / 2 islands at 3+ (best: 4)" for the `x2` cards). Private hand rendered only for the human on turn. Crow space and Lucky Fish track included. Nothing hard-coded — names, texts and tile pairings all come from the drawn stacks.

**Acceptance met:** all 8 action buttons work; no `alert('not yet implemented')` remains anywhere. Verified by the agent with 228 in-browser assertions, and independently by me with a separate end-to-end script (10/10, zero console errors, screenshot captured).

**Engine fix applied on the back of this:** `takeCrowGoal('recruit2')` and `completePrivateGoal(…, 'worker')` were adding workers to `workersInPersonalSupply`, while the `recruit2` reward tile correctly sets `pendingRecruit`. Since the UI places workers in all three cases, the Crow was netting **+2 free workers** and the private goal +1. Both now use the `pendingRecruit` convention — recruiting places from your existing supply, it does not conjure new workers.

---

### Phase 4 — Goal content (public goals unblocked; private goals still blocked)

- [ ] **4.1 Load the public goal cards** from `goal_cards.csv` into `PUBLIC_GOAL_STACKS` — 6 live groups × 6 cards, VP 3/4/5/7/9/11, excluding the two `Deprecated` groups. *(dispatched, session 1)*
- [ ] **4.2 Condition DSL + evaluator.** `src/engine/goal-conditions.js` exporting `checkGoalCondition(gameState, playerId, condition)` and `describeProgress(...)`. Metrics: `longestBridge`, `workerIslands`, `pagodaIslands`, `coins`, `bridgesFromIsland`, `pagodaHeight`, plus a generic `onIslands: 2` modifier for the `N x2` cards. *(dispatched, session 1)*
- [ ] **4.3 Enforce conditions.** `completePublicGoal()` ([game.js:390](src/engine/game.js#L390)) currently awards VP with **zero checking** — any player can claim any goal at any time. Same for `completePrivateGoal()`. Also fix `getValidActions()`, which lists every goal as completable.
- [ ] **4.4 Fix D10** — free pagoda floor should place a floor, not refund one.
- [ ] **4.5 Private goals — UNBLOCKED 25 July, in flight.** `Private-goals.csv` supplies 50 real cards. They sort into three buckets:
  - **State checks** over the existing metric system — the majority.
  - **Graph/geometry** — Corner to Corner (path between the two starters over your own bridges), Corner Connection, Big/Small Walk (4- and 3-island loops), Right/Left Corridor (3 islands in a vertical/horizontal line — note the CSV *titles* say Right/Left but the *descriptions* say vertical/horizontal; descriptions win), Parallel Lines, Dead End, Monopolist, and the island-size cards.
  - **Event-triggered** — cannot be judged from a state snapshot. Handled by a new per-player `eventFlags` object on the engine side.

  **`player.eventFlags` contract** (engine writes, `goal-conditions.js` reads; permanent once true, survives the undo round-trip):
  ```
  festivalsCalled: 0            festivalWithFewestWorkers: false
  festivalAlone: false          festivalWith3PlusOpponents: false
  festivalInvited2Islands: false  fishRestoredToThree: false
  twoWaterBonusesOneBridge: false  publicGoalsClaimed: 0
  ```
  Covers cards #16, #19, #26, #27, #30, #31, #33.

  **Rule adopted:** any card that cannot yet be implemented correctly evaluates to **false**, never auto-true. The old placeholder behaviour handed out free VP; an unclaimable card is strictly better than a free one.
- [ ] **4.6 Private goal card art** — `images/private_goals_front.png` is an 8033×3722 grid of the 50 fronts. Needs slicing into individual images and wiring into the goal-zone UI. Not started.

**Acceptance:** A goal cannot be claimed unless its condition is genuinely met.

---

### Phase 5 — Polish

- [x] **5.1 Bots fixed** ✅ (25 July). Before: driving the real `main.js` AI loop, heuristicBot failed **6000 of 6000** action attempts and finished 0 games (all 500-turn stalls); randomBot ~2600 failures, 0 finished. After: **72 games, 3385 actions, 0 failures, 0 stalls.** Changes: majority rule reimplemented to match the engine (workers + bridges + pagoda floors, ties qualify) instead of the old workers-only version; all `split('-')` id parsing removed; turn-state filtering added; heuristic rebalanced into approximate-VP units so terms are comparable — the Firefly Bonus now counts *all* owners' workers (it counted only our own), longest-chain value is now probed via `scoring.js` (it was worth zero), bridge cost uses the real per-cell price, and `move3` now ships actual `movements` (previously it returned a pathless action that made the AI loop spin forever at 800 ms/iteration). Head-to-head over 40 seeds each seat: heuristic beats random **39–1** and **37–3**.
  - Bots keep a private copy of the majority rule marked for deletion — `getIslandMajority` is now exported from the engine, so that duplication can go.
  - The bot-side turn-state filter becomes redundant once `getValidActions()` filters at source (in flight).
- [ ] **5.2 Resolve D9** — first verify whether cell-occupancy already prevents all crossings.
- [ ] **5.3 Automated smoke test.** One Playwright script: setup → 20 bot turns → assert no console errors and that the game reaches an end state. Replaces the 18 throwaway test files.
- [ ] **5.4 Update the `firefly-festival` skill** to match the final rules, including everything resolved in section 3.

---

## 5. Open Questions for Dean

Q1–Q4 resolved by decision on 25 July (see §3) — overturn any of them if the call was wrong. Remaining:

1. **Q7 — private goal cards.** `goal_cards.csv` covers public goals only. Do private goals have their own card list, or should they reuse the six public groups at fixed difficulties? **Blocks Phase 4.5.** The deck has been padded to 20 placeholders so it can't exhaust, but the conditions are still unverifiable strings and are currently auto-allowed.
2. **Q9 — the +15 longest-chain bonus has no floor.** The rules give the *table* bonus a 4-island minimum, but say only "the player with the longest chain overall scores a further +15". As implemented, a player whose longest chain is a single bridge (2 islands) collects 15 VP if nobody did better. Should the +15 also require a 4-island minimum? Current behaviour preserved pending your call.
3. **Q10 — Sorin on an empty island.** `holdFestival()` caps the island's pagoda even when it has zero floors, permanently blocking building there. Kept (the island is "spent", and it keeps the Sorin clock honest) but flagged.
6. **Q14 — parallel bridges and the Firefly Bonus.** Two bridges on one connection count the neighbouring island **once**, not twice. Almost certainly right, but unstated in the rules.
7. **Q11 — parallel bridges and tolls.** `buildBridge()` explicitly allows two bridges on the same connection. `validateWorkerPath()` charges based on whichever bridge appears **first in the array, regardless of owner** — so you can be charged a toll to cross a connection you own a free bridge on. The Move 3 UI deliberately mirrors this so the displayed toll always matches the charged toll. Needs a rules decision: cheapest-bridge-wins, or owner's-bridge-wins?
2. **Q8 — stack selection.** Implemented as "randomly draw 4 of the 6 live groups each game". Should it instead be a fixed 4?
3. **Q5** — Does the Lucky Fish track fully clear on any festival, or only for players present at it?
4. **Q6** — Confirm the pagoda coin reward is 1 / 2 / 3 for small / medium / large.
5. **Commit permission** — the previous session's bridge work is still uncommitted on `main`. Want me to commit as work lands, so an outage doesn't lose it?

---

## 5b. Where to pick up next session

The game is playable end to end. Ranked by value:

1. **Get Dean's answers to §5**, especially Q12 (one festival per island) and Q7 (private goal cards). Q12 changes the game's whole shape; Q7 is currently worth ~30 VP of free score per game.
2. **Private goal conditions** (Phase 4.5) — the last placeholder content in the game. Every private goal is claimable for free VP today. The UI labels them honestly, so it is visible rather than silent, but it is the biggest remaining correctness gap.
4. **End screen breakdown** (Phase 2.6) — chain length, chain bonus, crow penalty, coin tiebreaker. Currently raw VP only, so a player cannot see why they lost.
5. **Bots can't take Crow or Lucky Fish** — `getValidActions()` never emits them, so both are human-only. Bot games therefore under-use two of the eight actions and the Lucky Fish track barely fills.
6. **Tidy-ups:** delete the bots' now-redundant `filterByTurnState()` and their duplicate majority rule (the engine exports `getIslandMajority` now); fix the stale "bridges are free" comment in `smoke.mjs`; `completePrivateGoal()` doesn't call `checkEndGame()` while `completePublicGoal()` does.
7. **Balance.** Now that the engine is correct, the numbers mean something for the first time. Bot games run ~75 turns, winner ~160 VP against the design target of ~150. Worth a real look at the economy — coins ended around 17/player, and the Merchant goal ladder tops out at 18.

---

## 6. Critical Path

```
Phase 0 (hygiene)
   └─> Phase 1 (End Turn + legality + D1/D2/D3/D6)   ← unblocks all playtesting
          └─> Phase 2 (scoring + game end)
                 └─> Phase 3 (remaining action UIs)
                        └─> Phase 4 (goal content)   ← blocked on Dean
                               └─> Phase 5 (bots, polish)
```

Phase 1 is the highest-leverage work in the project: roughly two hours of changes converts the build from "bridge demo" into "playable, if incomplete, game."
