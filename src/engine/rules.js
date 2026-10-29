/**
 * Game rules, constants, and card definitions
 */

// Player colors
export const PLAYER_COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];

// Starting resources (from user input)
export const STARTING_RESOURCES = {
  // BAL-1 was a turn-order compensation — 4 coins for the first player, one more
  // for each later seat — and it was REVERTED on 26 July 2026 for inverting turn
  // order rather than levelling it (the ladder measured 10 / 28 / 32 / 30).
  //
  // BAL-28 (7 August 2026) brings it back at a bigger step, on the big board
  // only. The reversion was not wrong at the time; the economy moved under it.
  // Winning scores have inflated from ~150 to ~240, so the same coin buys far
  // less than it did — the note left on `--probe-seat` in sim.mjs put it exactly
  // right: "3 extra coins buy more when a festival is worth 19 VP than when it
  // is worth 43." A step of 1 now UNDER-corrects (4p: 27/26/26/21).
  coins: 5,
  /**
   * Extra starting coins per seat position after the first, so seat i starts
   * with `coins + i * coinsPerSeatStep`.
   *
   * BAL-28: **2**, and it applies ONLY on a board with more than one starter
   * island — the 18-island board, so 4-6 players. The 12-island board is
   * compensated in workers instead (`startWorkersFirstSeat`) and the two are
   * never combined; createGame() enforces that, not this file.
   *
   * Measured 7 Aug 2026, 3,000 jittered games per arm, worst seat deviation
   * against a 3.0pp noise floor:
   *
   *   4 players   flat 7.5pp  ->  +1: 4.2pp  ->  **+2: 1.5pp**  ->  +3: 5.2pp
   *   5 players   flat 9.7pp  ->                 **+2: 2.7pp**
   *   6 players   flat 7.6pp  ->                 **+2: 3.4pp** (gradient -0.9pp)
   *
   * 2 is the floor of the curve at every count on that board. Do not raise it
   * without re-measuring: it is tuned against an inflated score economy, and
   * fixing that inflation will make each coin worth more again.
   */
  coinsPerSeatStep: 2,
  /**
   * Force the seat COIN ladder on even where the board would use workers.
   * Default false. A probe hook for `--probe-coinstep`, which would otherwise
   * silently do nothing on the 12-island board — a wrong measurement rather than
   * a noisy one. Never true in a committed build.
   */
  forceSeatCoins: false,
  /**
   * Lucky Fish each player starts with. `player.fishMax` is seeded from it and a
   * festival refills to `fishMax` rather than to this constant.
   *
   * BAL-17 deleted the only rule that ever moved `fishMax`, so it is now
   * permanently equal to this number — see the note on `fishMax` in createGame()
   * for why the indirection is kept anyway. Read `player.fishMax` for "how many
   * fish does this player own"; this is only ever the setup value.
   *
   * BAL-29 gave this number a second job. A fish now buys EITHER a main action
   * at the Palace or 3 coins at the Prosperity area, so this is also the cap on
   * how many times a player can take Prosperity between festivals — which is the
   * whole of the end-game guarantee in PROSPERITY below. Changing it changes
   * both the fish economy and how hard the game is to stall.
   */
  fish: 3,
  workerOnBoard: 4,     // spread evenly across the starter island(s)
  /**
   * BAL-9: turn-order compensation is a WORKER PROGRESSION BY SEAT. The starting
   * player places `startWorkersFirstSeat` workers; every seat after them places
   * one more. So 2 players is 3 / 4, three is 3 / 4 / 5, four is 3 / 4 / 5 / 6,
   * and so on.
   *
   * With the starter island(s) drawn at random there is no placement decision
   * left to make, so the compensation can be a pure count. Everything not placed
   * waits in the personal supply, so every player still owns 12 workers whatever
   * their seat — only the split between board and supply moves.
   *
   * Measured at three players over 400 games per ladder: 4/4/4 gave seats
   * 47/33/20 and 3/4/4 gave 49/28/23, while 3/4/5 gave 38/33/29 — a 9-point
   * spread against 26-28, with every seat inside +/-2 sigma of an even share.
   * One step of compensation was not enough; the progression is.
   */
  startWorkersFirstSeat: 3,
  /**
   * Force the seat worker progression on even when the board has more than one
   * starter island. Default false, which leaves the 18-island board on flat
   * `workerOnBoard` — see the dilution note in createGame().
   *
   * A hook so `--probe-forceworkers` can measure the progression at 4+ players
   * without editing this file, in the same spirit as `coinsPerSeatStep`. Never
   * set true in a committed build without the measurement to justify it.
   */
  forceSeatProgression: false,
  workersInSupply: 8,   // remaining workers in personal supply (12 total)
  pagodaFloors: 12,     // in personal supply (R6 -- was 20; §2 "Per player")
  bridgeTokens: 20,     // in personal supply
};

/**
 * Sōrin tokens available in the game, by player count (§3.13).
 * This is a PLAYER-COUNT scaling, not a per-board constant -- a 2-player game on
 * the 12-island board and a 3-player game on the same board get different
 * supplies. `createGame()` reads this; the board configs deliberately carry no
 * `sorinCount`.
 */
export const SORIN_BY_PLAYER_COUNT = { 2: 6, 3: 8, 4: 10, 5: 12, 6: 15 };

// Board selection by player count
export const BOARD_FOR_PLAYER_COUNT = {
  2: '12-island',
  3: '12-island',
  4: '18-island',
  5: '18-island',
  6: '18-island',
};

// The published rulebook. This is the permanent link — nothing is bundled with
// the site, so the PDF can be revised without a redeploy. Linked from both the
// setup screen and the turn controls; opened in a new tab so a game in progress
// is never navigated away from.
export const RULEBOOK_URL = 'https://www.wombatgamefactory.com/files/firefly_festival_rulebook.pdf';

// AI difficulty levels
export const AI_DIFFICULTIES = {
  EASY: 'easy',      // Random moves
  HARD: 'hard',      // Heuristic evaluation
};

// Game phases
export const GAME_PHASES = {
  SETUP: 'setup',
  ACTION: 'action',
  END: 'end',
};

// Main actions
//
// BAL-29 took PROSPERITY back out of this list. It is a SIDE action now, not a
// main one — see SIDE_ACTIONS below and prosperity() in game.js. Anything that
// wants "the four things a turn's main action can be", or "what a Lucky Fish may
// buy", can read this object directly again, which was true before BAL-19 and is
// true once more.
export const MAIN_ACTIONS = {
  BUILD_BRIDGE: 'bridge',
  BUILD_PAGODA: 'pagoda',
  HOLD_FESTIVAL: 'festival',
  MOVE_3: 'move3',
};

/**
 * Side actions — a turn allows AT MOST ONE of these, on top of the main action.
 *
 * BAL-29 added PROSPERITY. Read the rulebook's way and there are still only
 * three side actions, because Prosperity is the Lucky Fish's SECOND DESTINATION
 * rather than a fourth thing you can do:
 *
 *   Complete a goal
 *   Use a Lucky Fish  ->  the PALACE           pay 3/4/5 coins, take a main action
 *                     ->  the PROSPERITY AREA  pay nothing, take PROSPERITY.coins
 *
 * The engine keeps them as separate entries because they are separate calls with
 * separate arguments — spendLuckyFish() takes the main action it is buying,
 * prosperity() takes nothing — and because getValidActions() has to be able to
 * offer one without the other (a player who cannot afford the Palace rung can
 * still reach the Prosperity area, which is the entire point of the rule).
 *
 * What matters is that BOTH spend the one side action, so nothing may gate
 * Prosperity on `mainActionDone` and everything must gate it on
 * `sideActionDone`.
 */
export const SIDE_ACTIONS = {
  COMPLETE_GOAL: 'goal',
  LUCKY_FISH: 'fish',
  PROSPERITY: 'prosperity',
};

/**
 * Island sizes: base VP per piece at a festival, worker capacity, and the
 * minimum pagoda height the island needs before a festival may be held there
 * (R9 / §5.4 req. 1 -- the `1+`, `3+`, `5` printed on the tile art).
 */
// BAL-4 (Dean, 26 July 2026): the VP ladder is flattened. It was 1 / 3 / 5 here
// and 1-2 / 3-4 / 5-6 on the tiles, which put winning scores at 210-260 against
// a design target of ~150. Festival VP was 66% of everything scored and the
// large islands alone carried 52% of it, so the per-piece multiplier — not any
// one component — was the inflation. The two variants of each size now score
// the SAME; they still differ in their pagoda reward.
//
// BAL-4a (Dean, 26 July 2026): large moved 3 -> 4. At a flat 1/2/3 the large
// island was the worst deal on the board — its entry cost is unchanged and is
// the steepest in the game (5 pagoda floors AND 5 bridges) while its payout had
// fallen 45%, so festivals on large islands dropped from 25% to 14%. Restoring
// the premium here is the one-variable alternative to lowering the entry cost.
//
// minFestivalHeight is untouched: it is the `1+ / 3+ / 5` printed on the art
// and is a build requirement, not a score.
export const ISLAND_SIZES = {
  small: { vpPerPiece: 1, workerCap: 4, minFestivalHeight: 1 },
  medium: { vpPerPiece: 2, workerCap: 5, minFestivalHeight: 3 },
  large: { vpPerPiece: 4, workerCap: 6, minFestivalHeight: 5 },
};

/**
 * Lucky Fish costs, in coins (R1). Indexed by how many fish THAT PLAYER has
 * already placed in the Palace: their 1st fish costs 3, their 2nd 5, their 3rd 7.
 * The track is per-player, not a shared 3-slot strip on the board -- see
 * `player.fishPlaced`.
 */
// BAL-14 (Dean, 26 July 2026): flattened from 3 / 5 / 7.
//
// The old top rung cost MORE than the action it bought. An extra main action is
// worth ~3 VP and a coin ~0.5, so the ladder ran +1.5 / +0.5 / -0.5 in surplus:
// a rational player never spent their third fish at all. That made BAL-13's
// fish sacrifice a non-decision — every measured player sold their third fish,
// at every price down to 4 coins, because they were disposing of something
// already worthless. At 3 / 4 / 5 all three fish are worth using
// (+1.5 / +1.0 / +0.5), so giving one up costs something real.
//
// It is also the price cut the economy needed: BAL-13 removed the old §7.3
// income without replacing it, and cheaper fish put the coins back through a
// sink players already understand rather than through a new faucet.
export const LUCKY_FISH_COSTS = [3, 4, 5];

/**
 * PROSPERITY (§5.5) — a SIDE action, taken by placing a Lucky Fish.
 *
 * BAL-29 (Dean, 8 August 2026) rewrote how this is paid for. Place one of your
 * Lucky Fish on the board's PROSPERITY AREA and take `coins`. It is a SIDE
 * action — the same slot as claiming a goal — so a player takes it INSTEAD OF a
 * goal, not as well as one, and at most once a turn by construction.
 *
 * The Lucky Fish now has two destinations, and both cost the same side action:
 *
 *   THE PALACE            pay 3/4/5 coins  -> one main action
 *   THE PROSPERITY AREA   pay nothing      -> `coins` coins
 *
 * Fish return from both areas together, in full, at any festival held where the
 * player has a worker (see holdFestival()). Nothing is destroyed. The price
 * ladder in LUCKY_FISH_COSTS counts PALACE fish only — `player.fishPlaced` —
 * so Prosperity never makes the next Palace fish dearer, and never satisfies
 * private goal #28 Fishy ("all of your fish in the Palace"). The Prosperity area
 * has its own counter, `player.fishProsperity`.
 *
 * WHY IT MOVED OFF THE MAIN ACTION. As a main action Prosperity was unlimited,
 * always legal and never blocked, so nothing in the rules structurally
 * guaranteed the game ends — a table could take it forever and advance none of
 * the three end triggers. The only defence was that stalling loses (3 coins is
 * 0 VP), which is an argument about incentives rather than a property of the
 * game. Paying with a fish replaces the argument with arithmetic: a player
 * cannot take Prosperity more than `STARTING_RESOURCES.fish` times without a
 * festival happening, and a festival spends a Sōrin, which IS the end-game
 * clock. Stalling now requires advancing the clock.
 *
 * WHY IT COSTS THE SIDE ACTION, measured 8 Aug 2026 over 200 games per arm at
 * 2 / 3 / 4 players (tests/tmp/bal29-prosperity-fish.mjs). A version costing NO
 * slot at all was tried first, on the theory that the fish was price enough. It
 * is not, and the fish is a weaker price than it looks: a fish's only other use
 * is the Palace, which costs the side action AND 3-5 coins, so a free Prosperity
 * is never the worse option and stops being a decision. Peak coins in play, at
 * four players:
 *
 *   no slot cost   158       <- against a 96-value coin supply. Unpayable.
 *   one per turn    59
 *   SIDE ACTION     32       <- exactly BAL-28's measured figure, and exactly
 *                               the setup deal
 *
 * Under the free version END COINS EQUALLED PEAK COINS: the money was taken and
 * never spent, which is a pile rather than an economy. Take-rate fell from
 * 0.46-0.60 of all turns to 0.17-0.23 once declining it bought something. This
 * is the same failure that killed the Crow and BAL-17's goal bin — a free coin
 * faucet becomes upkeep — and it showed up in the purse rather than in the
 * take-rate, which is why it needed measuring rather than reasoning about.
 *
 * All three arms ended 100% of 1,800 games, so the end-game guarantee above is
 * carried by the FISH and is independent of the slot cost. The two levers are
 * orthogonal: tune the economy here without touching what BAL-29 fixed.
 *
 * STILL NOT MEASURED: 5 and 6 players, where the coin supply is tightest; and
 * whether the valve is still in reach of the player who needs it, since fish
 * return only if you have a worker on a festival island and a trailing player is
 * least likely to be there. If that bites in a human game, the fix is to let
 * PROSPERITY fish return at ANY festival while Palace fish keep needing a worker
 * present.
 *
 * ------------------------------------------------------------------------
 * BAL-19 (Dean, 26 July 2026), which introduced this rule as the fifth MAIN
 * action. The reasoning below is why Prosperity exists at all and still stands;
 * only the way it is paid for has changed.
 *
 * It replaced BAL-17's "discard a private goal for £3", which is deleted. That
 * rule worked as an economy fix — destitution halved — but it turned the private
 * goal deck into a coin faucet: four cards were binned for every one completed,
 * 64% of bins happened in the first quarter of the game, and private goals fell
 * to 4.8% of all VP. It was the standard opening, not a rescue.
 *
 * Two properties this had and the bin did not, and BAL-29 keeps one of each:
 *
 *   - it COST THE WHOLE MAIN ACTION, so there was a real price. The bin was free,
 *     which is precisely why every player took it on turn one. BAL-29 charges
 *     the SIDE action instead — a smaller price, but a real one, and the
 *     measurement above is what settled that a real price was still needed.
 *   - it was INFINITE. The bin could run dry — an empty hand plus an empty purse
 *     on 10.4% of two-player turns — and a dry valve is why roughly 1% of games
 *     could not reach an end trigger at all. Measured over 1,400 games with this
 *     rule instead: zero unfinished games, at every price tested. BAL-29 makes
 *     the valve FINITE again (3 fish, refilled only at a festival), which is the
 *     number that was most at risk — and it held: zero unfinished games in
 *     1,800, at every player count, in every arm.
 *
 * The deck goes back to being quests: private goal completions measured
 * 1.12 -> 2.79 per player at 2p and 0.92 -> 2.36 at 3p, which is HIGHER than
 * running no valve at all (2.43 / 1.99) — a solvent player can chase a card
 * instead of limping.
 *
 * Priced at 3, not 5. Every price from 3 to 5 fixes the deadlock, so the choice
 * is about feel: at £5 the action was a deliberate choice roughly two turns in
 * three and inflated the winning score by 15 VP, while at £3 it is a genuine
 * rescue half the time. £3 is also exactly the first Lucky Fish rung, so taking
 * it buys back one action and nothing more.
 *
 * An OBJECT, not a bare number, so `sim.mjs` can re-price it at runtime and run
 * both arms the same day — GOAL_DISCARD_COINS was a number export and could not
 * be probed, which cost this project a round of work.
 */
export const PROSPERITY = {
  /** Flat payout, taken by everyone regardless of position. */
  coins: 3,
  /**
   * BAL-29: how many Lucky Fish one Prosperity costs. This is the whole of the
   * rule's price and the whole of its throttle — a player may take Prosperity
   * `floor(fish / fishCost)` times before a festival has to happen to refill
   * them, and that bound is the structural end-game guarantee described above.
   *
   * Probe-able for the same reason `coins` is: raising it to 2 is the cheapest
   * available nerf if the free action turns out to be taken every turn, and it
   * can be A/B'd without touching game.js.
   */
  fishCost: 1,
  /**
   * PROBE, off by default: make Prosperity a free action costing no slot at all.
   *
   * This was tried as the adopted rule and REJECTED on measurement — see the
   * peak-coin table above. It is kept as a switch rather than deleted because it
   * is the arm every future re-measurement has to compare against, and because
   * the last time this project deleted a rejected variant instead of leaving it
   * probe-able (GOAL_DISCARD_COINS) it cost a round of work to rebuild.
   *
   * Never true in a committed build.
   */
  freeAction: false,
  /**
   * RAMP: extra coins per island where this player owns the TOP floor of the
   * pagoda. Zero = the flat rule that was measured and adopted.
   *
   * Dean, 26 July 2026: the game used to carry a Prosperity action paying 1 coin
   * per pagoda, dropped as unnecessary. This is the contested version of that
   * idea - only ONE player can own the top floor of any pagoda, so it is a
   * majority marker you can read at a glance without counting anything, and a
   * sorin cap freezes it permanently.
   *
   * Set to 1 by `sim.mjs --probe-ramp=1` and measured against the flat rule
   * before any of it becomes real. Both arms run the same code path, which is
   * the whole reason the term lives here rather than in the harness.
   */
  perTopFloor: 0,
  /**
   * The OTHER ramp: extra coins per island where this player owns ANY pagoda
   * floor, not just the top one. This is the original Prosperity Dean ran for a
   * long time and then dropped - "1 coin per pagoda you have on the board".
   *
   * It ramps considerably harder than perTopFloor, because a player can hold a
   * floor in every pagoda on the map while owning the top of almost none.
   * Set by `sim.mjs --probe-ramp-any=1`. Zero = off.
   */
  perOwnedPagoda: 0,
};

// Maximum bridges any single island pair may carry (B10, §5.1)
export const MAX_BRIDGES_PER_CONNECTION = 3;

// Festival scoring
export const FESTIVAL = {
  // BAL-31 (Dean, 16 August 2026): DOWN TO 1 VP per worker, halving BAL-23.
  //
  // Observed in play, not in the simulator: in the FIRST FEW ROUNDS at HIGH
  // PLAYER COUNTS the bonus pays an enormous, unearnable lead to whoever calls
  // the game's first festival. The bonus counts every worker of EVERY owner on
  // the festival island and one bridge out, so it scales with the number of
  // players at the table while the caller's own investment does not. On the
  // 18-island side that is 4 starting workers per player - 24 on the board at
  // six players - all of them clustered on the starter islands before anyone has
  // spread out. An early seat calls on a crowded island and banks a payout no
  // later festival can match, on top of the 10 VP top rung of the Sōrin Bonus
  // (which is also front-loaded, and which did not exist when BAL-23 was set).
  //
  // At 1 the bonus still does the job BAL-23 gave it - it is still the only part
  // of a festival that belongs exclusively to the caller, so calling is still
  // worth more than being invited - but the first-mover spike is halved.
  //
  // NOT SIMULATED. Re-measure with `tests/tmp/sim.mjs --probe-firefly=2` for the
  // control arm, at 4 / 5 / 6 players especially; the figures BAL-23 quotes below
  // are all 2-player and predate the Sōrin Bonus.
  //
  // ---- BAL-23 (Dean, 26 July 2026), SUPERSEDED: 2 VP per worker ----
  //
  // BAL-4 halved it because the bonus is FLAT — it does not scale with the island
  // tile — so at 2 it would have grown to ~40% of all festival VP once the tile
  // ladder was flattened to 1/2/3. That is exactly what it now does (55% of the
  // caller's VP at 2 players), and it is now the POINT rather than the problem.
  //
  // What changed in between is BAL-18. Deleting the piece-majority requirement
  // opened up WHO may call a festival and, as a side effect, cut the caller's
  // share of one from 73% to 67% — the majority rule had been the thing that made
  // a festival yours. The Firefly Bonus is the only part of a festival that
  // belongs exclusively to the caller, so it is the lever that restores that
  // without gating access again: measured, the caller keeps 74% at 2 VP.
  //
  // It also fixes the deeper problem. Festival VP was the single biggest source
  // of points in the game and leading it predicted winning at 52% — a coin flip.
  // At 2 VP that is 64%, and the whole predictor table compresses from a 52-81
  // spread to 63-75, so no single path dominates.
  //
  // Note it does NOT make festivals more frequent (5.00 -> 5.15 per game at 2p):
  // they are capped by the Sorin supply, not by their reward. It changes WHICH
  // island is worth calling on — a flat bonus lifts a small-island festival 46%
  // against a large one's 17%.
  fireflyBonusPerWorker: 1,  // BAL-31: 1 VP per adjacent worker (was 2)

  /**
   * SŌRIN BONUS (Dean, 7 August 2026) — a declining VP bonus paid to the player
   * who CALLS a festival, on top of everything else the festival pays.
   *
   * One shared track for the whole table, indexed by how many festivals the GAME
   * has already held: the 1st festival of the game pays its caller 10, the 2nd
   * pays 8, and so on. Not per player — a player's third festival pays whatever
   * rung the table has reached, not the third rung.
   *
   * Past the end of the ladder the bonus is 0, which is why the array ends in an
   * explicit 0 rather than simply stopping: the last rung is a rule ("the 9th
   * festival onwards pays nothing"), not an accident of array length, and the
   * ladder is displayed to the player.
   *
   * The same ladder is used at EVERY player count. Player count changes only how
   * far down it a game gets, because SORIN_BY_PLAYER_COUNT sets how many
   * festivals exist: 2p reaches rung 6 (3 VP), 3p reaches rung 8 (1 VP), and
   * 4-6p run off the end into the zeroes.
   *
   * Lives inside FESTIVAL rather than as its own `const` so `sim.mjs` can
   * re-price it at runtime — the same trap GOAL_DISCARD_COINS fell into as a
   * bare number export. Read `FESTIVAL.sorinBonusLadder` through
   * festivalSorinBonus(), never a copy.
   */
  sorinBonusLadder: [10, 8, 6, 5, 4, 3, 2, 1, 0],
};

/**
 * The Sōrin Bonus the NEXT festival will pay its caller.
 *
 * @param {number} festivalsHeld  festivals already held this game (`gameState.festivalsHeld`)
 * @returns {number} VP — 0 once the ladder is exhausted
 *
 * Exported because three places need the same number and a second implementation
 * would drift: the engine awards it, the bot prices it, and the UI shows it.
 */
export function festivalSorinBonus(festivalsHeld) {
  const ladder = FESTIVAL.sorinBonusLadder;
  if (!Array.isArray(ladder) || ladder.length === 0) return 0;
  const index = Math.max(0, Math.floor(festivalsHeld || 0));
  return index < ladder.length ? ladder[index] : 0;
}

/**
 * BAL-30 (Dean, 8 August 2026): `LONGEST_CHAIN` is DELETED, and with it the flat
 * +15 VP that went to whoever held the largest island group of all.
 *
 * End-game island scoring is now purely self-referential: each player looks their
 * own largest group up in their own board side's ladder (`chainBonusTable` in
 * boards.js) and scores that, full stop. No term in final scoring compares one
 * player's network against another's.
 *
 * It was the one WINNER-TAKES-ALL term in the game's scoring - the ladder beside
 * it pays every player something, this paid exactly one - and it is gone for that
 * reason. The ladder is untouched: BAL-24 left it alone deliberately, and
 * measurement has repeatedly shown that shrinking the LADDER makes blowouts
 * WORSE (42% -> 47%), because the ladder is what pays a trailing player.
 *
 * There is deliberately no replacement constant and no zeroed stub. A constant
 * pinned at 0 is a rule nobody can see; scoring.js simply no longer has the term.
 */

// Number of public goal stacks in play (§3.5 -- 4 of the 6 goal types are chosen)
export const PUBLIC_GOAL_SLOTS = 4;

// VP awarded per difficulty level (index 0 = difficulty 1)
export const GOAL_VP_CURVE = [3, 4, 5, 7, 9, 11];

/**
 * Public Goal Cards (6 live categories × 6 difficulty levels), from goal_cards.csv.
 * The Infrastructure and "Ready to Go!" groups are deprecated and excluded.
 *
 * Every card carries a machine-checkable `condition` object:
 *   {
 *     metric:    one of 'longestBridge' | 'workerIslands' | 'pagodaIslands' |
 *                'coins' | 'bridgesFromIsland' | 'pagodaHeight'
 *     op:        comparison operator, always '>=' for the current cards
 *     value:     the threshold to compare against
 *     onIslands: (optional, default 1) for per-island metrics, how many
 *                DIFFERENT islands must independently meet the threshold.
 *                The "N x2" cards use onIslands: 2.
 *   }
 * Conditions are plain JSON (state is snapshotted with JSON round-tripping).
 * `text` is the display line shown by the UI; `value` fills in the "this many".
 * See goal-conditions.js for evaluation.
 */
export const GOAL_GROUPS = [
  {
    type: 'architect',
    name: 'Architect',
    text: 'Build a Bridge this length, or longer.',
    metric: 'longestBridge',
    idPrefix: 'A',
    // difficulty 1..6 -- a number, or [value, onIslands] for the "N x2" form
    thresholds: [2, 3, 4, 5, 6, 7],
  },
  {
    type: 'diversity',
    name: 'Diversity',
    text: 'Have Workers on this many islands, or more.',
    metric: 'workerIslands',
    idPrefix: 'B',
    thresholds: [4, 5, 6, 7, 8, 9],
  },
  {
    type: 'empire',
    name: 'Empire',
    text: 'Have a pagoda on this many islands, or more.',
    metric: 'pagodaIslands',
    idPrefix: 'C',
    thresholds: [2, 3, 4, 5, 6, 7],
  },
  {
    type: 'merchant',
    name: 'Merchant',
    text: 'Have this many coins, or more.',
    metric: 'coins',
    idPrefix: 'E',
    // BAL-3 was raised to [10, 13, 16, 20, 24, 28] and REVERTED (Dean, 26 July
    // 2026). The stack did clear 5.89 of 6 cards per game when it was measured,
    // but that measurement predated the AI being able to spend the Lucky Fish.
    // The Fish is a 3/5/7-coin sink, and switching it on dropped Merchant to
    // 1.63 of 6 all by itself. Raising the thresholds on top of that took it to
    // 1.03 — from the easiest stack in the game to the hardest. The economy
    // fixed the goal; the goal did not need fixing. Left at the printed values.
    thresholds: [8, 10, 12, 14, 16, 18],
  },
  {
    type: 'hubs',
    name: 'Hubs',
    text: 'Have this many bridges from 1 island.',
    metric: 'bridgesFromIsland',
    idPrefix: 'F',
    thresholds: [2, 3, 4, [3, 2], [4, 2], 5],
  },
  {
    type: 'tower',
    name: 'Tower',
    text: 'Have a pagoda floor of this height, or higher.',
    metric: 'pagodaHeight',
    idPrefix: 'G',
    thresholds: [2, 3, [3, 2], 4, [4, 2], 5],
  },
];

function buildGoalCards(group) {
  return group.thresholds.map((threshold, index) => {
    const value = Array.isArray(threshold) ? threshold[0] : threshold;
    const onIslands = Array.isArray(threshold) ? threshold[1] : 1;
    const condition = { metric: group.metric, op: '>=', value, onIslands };
    return {
      id: `${group.idPrefix}${index + 1}`,
      difficulty: index + 1,
      vp: GOAL_VP_CURVE[index],
      text: group.text,
      // Display form of the threshold, e.g. '4' or '3 x2' (x2 = on two islands)
      label: onIslands > 1 ? `${value} x${onIslands}` : `${value}`,
      condition,
    };
  });
}

export const PUBLIC_GOAL_STACKS = GOAL_GROUPS.map(group => ({
  type: group.type,
  name: group.name,
  text: group.text,
  cards: buildGoalCards(group),
}));

/**
 * PUBLIC GOAL MODES — chosen at game creation via createGame(..., { goalMode }).
 *
 *   'classic' (default) - the 4 ladder stacks above (`gameState.publicGoalStacks`),
 *                         claimed with completePublicGoal(). Emptying every stack
 *                         is one of the three end-game triggers.
 *   'race'              - 4 single "race goal" cards (`gameState.raceGoals`),
 *                         claimed with claimRaceGoal(). Each card has 2 or 3
 *                         payout spaces (12 / 8 / 4 VP; no 4 at two players),
 *                         every player may claim each card at most once, and
 *                         claiming PAYS ONE OF YOUR WORKERS onto the card. There
 *                         is NO "all public goals claimed" end trigger in race
 *                         mode, and `gameState.publicGoalStacks` is [].
 *
 * A state without `goalMode` (an older save) reads as classic.
 */
export const GOAL_MODES = Object.freeze({
  CLASSIC: 'classic',
  RACE: 'race',
});

/** The three race-goal categories. Setup deals one card from each. */
export const RACE_GOAL_CATEGORIES = Object.freeze(['pagoda', 'bridge', 'worker']);

/** How many race goals are in play: one per category plus one more at random. */
export const RACE_GOALS_DEALT = 4;

/** VP per payout space, first claimant first. Two players use only the first two. */
export const RACE_GOAL_PAYOUTS = Object.freeze([12, 8, 4]);

/**
 * The payout spaces a race goal card has at this player count — index = space.
 * [12, 8, 4] at 3+ players, [12, 8] at 2 players (no third space).
 */
export function getRaceGoalPayouts(playerCount) {
  return playerCount <= 2 ? RACE_GOAL_PAYOUTS.slice(0, 2) : RACE_GOAL_PAYOUTS.slice();
}

/**
 * The 12 race goal cards.
 *
 * Card shape: { id, slug, name, category, text, condition, canBeLost, image }
 *   id        - 'R1'..'R12', unique
 *   slug      - snake_case key; the art is `goal_race_<slug>.png`
 *   category  - 'pagoda' | 'bridge' | 'worker'
 *   text      - the printed rules line (British English, hyphens only)
 *   condition - same flat JSON object every other goal uses (goal-conditions.js)
 *   canBeLost - true for the worker cards: they read a position that can be
 *               undone (workers move away), so a player can qualify and later stop
 *               qualifying. Informational for UI/bot - a claim is never revoked.
 *   image     - artwork filename
 *
 * Dealt copies in `gameState.raceGoals` additionally carry `claims: []`, each
 * claim being { playerId, vp, space } (space 0 = the first, 12 VP space).
 */
const RACE_GOAL_DATA = [
  // --- Pagoda ---
  { id: 'R1', slug: 'seven_floors', name: 'Seven Floors', category: 'pagoda',
    text: 'Have built 7 of your pagoda floors.',
    condition: { metric: 'pagodaFloorsBuilt', op: '>=', value: 7 } },
  { id: 'R2', slug: 'empire', name: 'Empire', category: 'pagoda',
    text: 'Have your pagoda floors on 5 different islands.',
    condition: { metric: 'pagodaIslands', op: '>=', value: 5 } },
  { id: 'R3', slug: 'three_shrines', name: 'Three Shrines', category: 'pagoda',
    text: 'Have your pagoda floors on a Small, a Medium and a Large island.',
    condition: { metric: 'pagodaSizeVariety', op: '>=', value: 3 } },
  { id: 'R4', slug: 'sister_pagodas', name: 'Sister Pagodas', category: 'pagoda',
    text: 'Have a pagoda floor at level 4 or higher on 2 different islands.',
    condition: { metric: 'pagodaHeight', op: '>=', value: 4, onIslands: 2 } },

  // --- Bridge ---
  { id: 'R5', slug: 'bridge_master', name: 'Bridge Master', category: 'bridge',
    text: 'Have built 8 separate bridges.',
    condition: { metric: 'bridgeCount', op: '>=', value: 8 } },
  { id: 'R6', slug: 'crossroads', name: 'Crossroads', category: 'bridge',
    text: 'Have 3 islands that each have 3 or more of your bridges touching them.',
    condition: { metric: 'bridgesFromIsland', op: '>=', value: 3, onIslands: 3 } },
  { id: 'R7', slug: 'pagoda_road', name: 'Pagoda Road', category: 'bridge',
    text: 'Have 4 islands holding your pagoda floors, all joined by your own bridges.',
    condition: { metric: 'connectedPagodaIslands', op: '>=', value: 4 } },
  { id: 'R8', slug: 'grand_landings', name: 'Grand Landings', category: 'bridge',
    text: 'Have your bridges touching 3 Large islands.',
    condition: { metric: 'bridgesFromIsland', op: '>=', value: 1, onIslands: 3, islandFilter: 'large' } },

  // --- Worker (positions that can be lost) ---
  { id: 'R9', slug: 'wanderers', name: 'Wanderers', category: 'worker',
    text: 'Have your workers on 6 different non-starter islands at the same time.',
    condition: { metric: 'ownWorkers', op: '>=', value: 1, onIslands: 6, islandFilter: 'nonStarter' } },
  { id: 'R10', slug: 'great_gathering', name: 'Great Gathering', category: 'worker',
    text: 'Have 10 of your workers on islands at the same time.',
    condition: { metric: 'workersOnIslands', op: '>=', value: 10 } },
  { id: 'R11', slug: 'shrine_keepers', name: 'Shrine Keepers', category: 'worker',
    text: 'Have your workers on 4 islands that each hold one of your pagoda floors.',
    condition: { metric: 'workerWithOwnFloor', op: '>=', value: 1, onIslands: 4 } },
  { id: 'R12', slug: 'grand_tour', name: 'Grand Tour', category: 'worker',
    text: 'Have your workers on 3 Large islands at the same time.',
    condition: { metric: 'ownWorkers', op: '>=', value: 1, onIslands: 3, islandFilter: 'large' } },
];

export const RACE_GOALS = Object.freeze(RACE_GOAL_DATA.map(card => Object.freeze({
  ...card,
  condition: Object.freeze({ ...card.condition }),
  canBeLost: card.category === 'worker',
  image: `goal_race_${card.slug}.png`,
})));

/** A fresh, mutable, JSON-safe copy of a race card for the game state. */
function dealtRaceCard(card) {
  return { ...card, condition: { ...card.condition }, claims: [] };
}

/**
 * Deal the race goals for a game: one random card from EACH category (in
 * RACE_GOAL_CATEGORIES order: pagoda, bridge, worker), then one more at random
 * from the 9 left. Returns RACE_GOALS_DEALT fresh cards, each with `claims: []`.
 *
 * rng: optional function returning 0..1 (seedable in tests).
 */
export function dealRaceGoals(rng = Math.random) {
  const dealt = [];
  for (const category of RACE_GOAL_CATEGORIES) {
    const pool = RACE_GOALS.filter(card => card.category === category);
    dealt.push(pool[Math.floor(rng() * pool.length)]);
  }
  const rest = RACE_GOALS.filter(card => !dealt.includes(card));
  while (dealt.length < RACE_GOALS_DEALT) {
    dealt.push(rest.splice(Math.floor(rng() * rest.length), 1)[0]);
  }
  return dealt.map(dealtRaceCard);
}

// How many private goals each player is dealt at setup
export const PRIVATE_GOALS_PER_PLAYER = 2;

/**
 * Private Goal Cards — the 50 real cards from `Private-goals.csv` (Q7, answered
 * 25 July). These replace the 20 generated placeholders; every card now carries
 * a machine-checkable `condition` object, so the "string condition is
 * unverifiable, therefore allow it" tolerance in game.js is dead code and
 * private goals are no longer free VP.
 *
 * Card shape: { id, title, text, vp, group, icon, condition }
 *   id     - the CSV `Card#` (1..50), unique across the deck
 *   title  - the card's name
 *   text   - the printed description (the rules text the player reads)
 *   vp     - parsed out of the CSV's `@vp` image filename (`vp_10.png` -> 10)
 *   group  - the CSV's `@background` thematic grouping
 *   icon   - the CSV's `@icon` image filename
 *   condition - see goal-conditions.js. Same flat JSON object the public cards
 *               use, extended with three optional fields:
 *                 param        secondary number (min bridge length, loop size)
 *                 islandFilter 'starter' | 'nonStarter' | 'small' | 'medium' | 'large'
 *                 flag         key into player.eventFlags, for metric 'eventFlag'
 *
 * EVENT-TRIGGERED CARDS. Seven cards reward something that HAPPENED and cannot
 * be seen in a state snapshot ("score if you start a festival with no other
 * player's workers"). Those read `player.eventFlags[...]`, which the engine
 * maintains; a missing flag reads as false, never as met.
 *
 * Deck size: 6 players x 2 dealt = 12, plus up to 8 `PG` water-bonus tiles on
 * the 18-island map that draw an extra card mid-game. 50 covers it comfortably.
 */

// Thematic groupings, from the CSV's `@background` column
const PRIVATE_GOAL_GROUPS = {
  CONNECTIONS: 'Island Connections',
  BRIDGES: 'Bridge Achievements',
  MEEPLES: 'Meeple Placement',
  PAGODAS: 'Pagoda Achievements',
  ECONOMIC: 'Economic & Mixed',
  CREATIVE: 'Additional Creative Goals',
  BRIDGE_FOCUS: 'Bridge Focused',
  PAGODA_FOCUS: 'Pagoda Focused',
  WORKER_FOCUS: 'Worker Focused',
  MIXED: 'Mixed',
};

const G = PRIVATE_GOAL_GROUPS;

/**
 * The card table, in CSV order. `vp` is the artwork filename exactly as the CSV
 * gives it; the number is parsed out below rather than transcribed by hand, so
 * the VP on the card and the VP in the engine cannot drift apart.
 */
const PRIVATE_GOAL_DATA = [
  // --- Specific island connections (graph shape of your own bridge network) ---
  { id: 1, group: G.CONNECTIONS, icon: 'island.png', vp: 'vp_10.png', title: 'Corner to Corner',
    text: 'Build a continuous connection of your own bridges between the 2 starting islands',
    condition: { metric: 'startersConnected', op: '>=', value: 1 } },
  { id: 2, group: G.CONNECTIONS, icon: 'island.png', vp: 'vp_10.png', title: 'Corner Connection',
    text: 'Build a continuous connection of your own bridges between any two corner islands',
    condition: { metric: 'cornersConnected', op: '>=', value: 1 } },
  { id: 3, group: G.CONNECTIONS, icon: 'island.png', vp: 'vp_7.png', title: 'Hub Master',
    text: 'Have 3 bridges starting from the same island',
    condition: { metric: 'bridgesFromIsland', op: '>=', value: 3 } },
  // NOTE: the CSV titles for cards 4 and 5 say "Right"/"Left", but the
  // descriptions say vertical/horizontal. The descriptions are implemented.
  { id: 4, group: G.CONNECTIONS, icon: 'island.png', vp: 'vp_6.png', title: 'Right Corridor',
    text: 'Build bridges connecting 3 islands in a vertical line',
    condition: { metric: 'verticalLineIslands', op: '>=', value: 3 } },
  { id: 5, group: G.CONNECTIONS, icon: 'island.png', vp: 'vp_6.png', title: 'Left Alliance',
    text: 'Build bridges connecting 3 islands in a horizontal line',
    condition: { metric: 'horizontalLineIslands', op: '>=', value: 3 } },
  { id: 6, group: G.CONNECTIONS, icon: 'island.png', vp: 'vp_10.png', title: 'Big Walk',
    text: 'Build Bridges connecting 4 islands in an unbroken loop. A/B/C/D/A',
    condition: { metric: 'ownLoopOfSize', op: '>=', value: 1, param: 4 } },
  { id: 7, group: G.CONNECTIONS, icon: 'island.png', vp: 'vp_8.png', title: 'Small Walk',
    text: 'Build Bridges connecting 3 islands in an unbroken loop. A/B/C/A',
    condition: { metric: 'ownLoopOfSize', op: '>=', value: 1, param: 3 } },
  { id: 8, group: G.CONNECTIONS, icon: 'island.png', vp: 'vp_6.png', title: 'Island Neighbours',
    text: 'Have pagoda pieces on 3 islands that are connected together by your bridges',
    condition: { metric: 'connectedPagodaIslands', op: '>=', value: 3 } },

  // --- Bridge achievements ---
  { id: 9, group: G.BRIDGES, icon: 'bridge.png', vp: 'vp_5.png', title: 'Master Builder',
    text: 'Have 2 bridges connecting to the same island',
    condition: { metric: 'bridgesFromIsland', op: '>=', value: 2 } },
  { id: 10, group: G.BRIDGES, icon: 'bridge.png', vp: 'vp_8.png', title: 'Long Road',
    text: 'Build a bridge of at least 4 pieces',
    condition: { metric: 'longestBridge', op: '>=', value: 4 } },
  { id: 11, group: G.BRIDGES, icon: 'bridge.png', vp: 'vp_6.png', title: 'Double Bridges',
    text: 'Have 2 bridges connecting the same island pair.',
    condition: { metric: 'maxBridgesPerConnection', op: '>=', value: 2 } },
  { id: 12, group: G.BRIDGES, icon: 'bridge.png', vp: 'vp_5.png', title: 'Toll Collector',
    text: 'Have bridges to at least 4 different islands',
    condition: { metric: 'bridgeIslands', op: '>=', value: 4 } },
  { id: 13, group: G.BRIDGES, icon: 'bridge.png', vp: 'vp_5.png', title: 'Bridge Baron',
    text: 'Have built at least 5 of your personal bridge pieces.',
    condition: { metric: 'bridgePieces', op: '>=', value: 5 } },
  { id: 14, group: G.BRIDGES, icon: 'bridge.png', vp: 'vp_9.png', title: 'Efficient Engineer',
    text: 'Have at least 3 bridges of length 3+',
    condition: { metric: 'bridgesOfMinLength', op: '>=', value: 3, param: 3 } },

  // --- Meeple placement ---
  { id: 15, group: G.MEEPLES, icon: 'bridge.png', vp: 'vp_8.png', title: 'Widespread Influence',
    text: 'Have meeples on at least 5 different islands (Starting islands count)',
    condition: { metric: 'workerIslands', op: '>=', value: 5 } },
  { id: 16, group: G.MEEPLES, icon: 'worker.png', vp: 'vp_7.png', title: 'Bring a Friend',
    text: 'Score if you start a Festival and have the fewest workers.',
    condition: { metric: 'eventFlag', op: '>=', value: 1, flag: 'festivalWithFewestWorkers' } },
  { id: 17, group: G.MEEPLES, icon: 'worker.png', vp: 'vp_9.png', title: 'Majority Rule',
    text: 'Have most meeples on at least 3 different islands simultaneously',
    condition: { metric: 'workerMajority', op: '>=', value: 1, onIslands: 3 } },
  { id: 18, group: G.MEEPLES, icon: 'worker.png', vp: 'vp_10.png', title: 'Starter Dominance',
    text: 'Have most meeples on both starter islands simultaneously',
    condition: { metric: 'workerMajority', op: '>=', value: 1, onIslands: 2, islandFilter: 'starter' } },
  { id: 19, group: G.MEEPLES, icon: 'worker.png', vp: 'vp_10.png', title: 'Dancing Alone',
    text: "Score if you start a Festival with no other player's workers.",
    condition: { metric: 'eventFlag', op: '>=', value: 1, flag: 'festivalAlone' } },

  // --- Pagoda achievements ---
  { id: 20, group: G.PAGODAS, icon: 'pagoda.png', vp: 'vp_7.png', title: 'Tall Tower',
    text: 'Have a pagoda floor on level 5',
    condition: { metric: 'pagodaHeight', op: '>=', value: 5 } },
  { id: 21, group: G.PAGODAS, icon: 'pagoda.png', vp: 'vp_10.png', title: 'Wide Empire',
    text: 'Have a pagoda floor on at least 4 different islands',
    condition: { metric: 'pagodaIslands', op: '>=', value: 4 } },
  { id: 22, group: G.PAGODAS, icon: 'pagoda.png', vp: 'vp_5.png', title: 'Size Collector',
    text: 'Have a pagoda floor on at least one Small, one Medium, and one Large island',
    condition: { metric: 'pagodaSizeVariety', op: '>=', value: 3 } },
  // "2 of your pagoda floors on level 4 or higher" read as two TOWERS (the card
  // title), i.e. level 4+ on two different islands, not levels 4 and 5 of one.
  { id: 23, group: G.PAGODAS, icon: 'pagoda.png', vp: 'vp_9.png', title: 'Double Towers',
    text: 'Have 2 of your pagodas floors on level 4 or higher',
    condition: { metric: 'pagodaHeight', op: '>=', value: 4, onIslands: 2 } },
  { id: 24, group: G.PAGODAS, icon: 'pagoda.png', vp: 'vp_10.png', title: 'Island Monopoly',
    text: 'Have 3 or more pagoda floors on a single island',
    condition: { metric: 'ownPagodaFloors', op: '>=', value: 3 } },

  // --- Economic & mixed ---
  { id: 25, group: G.ECONOMIC, icon: 'coin.png', vp: 'vp_6.png', title: 'Wealthy Merchant',
    text: 'Have 10 or more coins',
    condition: { metric: 'coins', op: '>=', value: 10 } },
  // BAL-13: was "Gain back 3 fish after a Festival", reworded against the
  // player's OWN supply, which is what the flag has always meant (the engine
  // only ever checked that they gained ANY fish back).
  //
  // KEPT after BAL-17 deleted the rule that could lower a player's maximum. The
  // wording reads better than a printed 3 and is robust to any future change in
  // the fish count — see the `fishMax` note in createGame().
  { id: 26, group: G.ECONOMIC, icon: 'palace.png', vp: 'vp_5.png', title: 'Palace Patron',
    text: 'Gain back all of your fish after a Festival.',
    condition: { metric: 'eventFlag', op: '>=', value: 1, flag: 'fishRestored' } },
  { id: 27, group: G.ECONOMIC, icon: 'festival.png', vp: 'vp_8.png', title: 'Festival Fortune',
    text: 'Score if you start a Festival on an island with 3+ opponent meeples on it',
    condition: { metric: 'eventFlag', op: '>=', value: 1, flag: 'festivalWith3PlusOpponents' } },
  // "In the Palace" = fish you have spent on the Lucky Fish track. The track is
  // per-player (R1), so this is all of your own fish spent at once (they come
  // back when you have a worker at a festival).
  //
  // BAL-13: measured against the player's OWN maximum rather than a literal 3 —
  // `allFishInPalace` is 1 exactly when fishPlaced >= fishMax, so the card says
  // "all of your fish" and that is what it checks.
  //
  // KEPT after BAL-17. Nothing lowers `fishMax` any more, so this is the same
  // test as a printed 3 today; it is the wording Dean specified and it survives
  // any future change to how many fish a player owns.
  { id: 28, group: G.ECONOMIC, icon: 'bonus_action.png', vp: 'vp_7.png', title: 'Fishy',
    text: 'Have all of your fish in the Palace',
    condition: { metric: 'allFishInPalace', op: '>=', value: 1 } },
  { id: 29, group: G.ECONOMIC, icon: 'island.png', vp: 'vp_7.png', title: 'Size Matters',
    text: 'Have meeples on islands of all 3 sizes - Small/Medium/Large',
    condition: { metric: 'workerSizeVariety', op: '>=', value: 3 } },
  { id: 30, group: G.ECONOMIC, icon: 'festival.png', vp: 'vp_9.png', title: 'Come Together',
    text: 'Score if you start a Festival that invites meeples from 2 different islands',
    condition: { metric: 'eventFlag', op: '>=', value: 1, flag: 'festivalInvited2Islands' } },

  // --- Additional creative goals ---
  { id: 31, group: G.CREATIVE, icon: 'bridge.png', vp: 'vp_8.png', title: 'Water Wealth',
    text: 'Score when you collect 2 water bonuses with 1 bridge',
    condition: { metric: 'eventFlag', op: '>=', value: 1, flag: 'twoWaterBonusesOneBridge' } },
  { id: 32, group: G.CREATIVE, icon: 'bridge.png', vp: 'vp_8.png', title: 'Starter',
    text: 'Have 3 or more bridges touching either Starter island',
    condition: { metric: 'bridgesFromIsland', op: '>=', value: 3, islandFilter: 'starter' } },
  { id: 33, group: G.CREATIVE, icon: 'goal_public.png', vp: 'vp_5.png', title: 'Goal Achiever',
    text: 'Claim at least 3 public goal cards',
    condition: { metric: 'eventFlag', op: '>=', value: 3, flag: 'publicGoalsClaimed' } },
  { id: 34, group: G.CREATIVE, icon: 'boat.png', vp: 'vp_5.png', title: 'Can I Come?',
    text: 'Apart from the start islands, be on an island with every other player.',
    condition: { metric: 'allPlayersPresent', op: '>=', value: 1, islandFilter: 'nonStarter' } },

  // --- Bridge focused ---
  { id: 35, group: G.BRIDGE_FOCUS, icon: 'bridge.png', vp: 'vp_10.png', title: 'Dead End',
    text: 'Have at least 3 bridges that connect to islands with no other bridges.',
    condition: { metric: 'deadEndBridges', op: '>=', value: 3 } },
  { id: 36, group: G.BRIDGE_FOCUS, icon: 'bridge.png', vp: 'vp_7.png', title: 'Bridge Builder',
    text: 'Have built at least 8 of your bridge pieces',
    condition: { metric: 'bridgePieces', op: '>=', value: 8 } },
  { id: 37, group: G.BRIDGE_FOCUS, icon: 'bridge.png', vp: 'vp_8.png', title: 'Parallel Lines',
    text: 'Have 2 separate bridges of length 3+ that run parallel (same orientation)',
    condition: { metric: 'parallelBridges', op: '>=', value: 2, param: 3 } },
  { id: 38, group: G.BRIDGE_FOCUS, icon: 'bridge.png', vp: 'vp_10.png', title: "Spider's Web",
    text: 'Have bridges connecting to 6 or more different islands',
    condition: { metric: 'bridgeIslands', op: '>=', value: 6 } },

  // --- Pagoda focused ---
  { id: 39, group: G.PAGODA_FOCUS, icon: 'pagoda.png', vp: 'vp_10.png', title: 'Ground Floor',
    text: 'Have pagoda floors on at least 6 different islands',
    condition: { metric: 'pagodaIslands', op: '>=', value: 6 } },
  { id: 40, group: G.PAGODA_FOCUS, icon: 'pagoda.png', vp: 'vp_7.png', title: 'Skyscraper',
    text: 'Have pagodas on 2 islands both at level 3 or higher',
    condition: { metric: 'pagodaHeight', op: '>=', value: 3, onIslands: 2 } },
  { id: 41, group: G.PAGODA_FOCUS, icon: 'pagoda.png', vp: 'vp_8.png', title: 'Small Wonder',
    text: 'Have a pagoda at level 4 or higher on a small island',
    condition: { metric: 'pagodaHeight', op: '>=', value: 4, islandFilter: 'small' } },
  { id: 42, group: G.PAGODA_FOCUS, icon: 'pagoda.png', vp: 'vp_10.png', title: 'Monopolist',
    text: 'Have the highest pagoda on at least 3 different islands simultaneously',
    condition: { metric: 'tallestPagodaOwner', op: '>=', value: 1, onIslands: 3 } },

  // --- Worker focused ---
  { id: 43, group: G.WORKER_FOCUS, icon: 'worker.png', vp: 'vp_7.png', title: 'Lone Wolf',
    text: 'Have exactly 1 worker on at least 4 different islands simultaneously',
    condition: { metric: 'ownWorkers', op: '==', value: 1, onIslands: 4 } },
  // BAL-8: the two-player opening puts 3 or 4 workers on the single starter
  // island, which satisfied this card at SETUP — free VP to whoever was dealt
  // it. Restricted to non-starter islands, which is the card's intent anyway:
  // "overcrowded" should mean an island you pushed into, not the one you were
  // handed. tests/goals-check.mjs is what caught it — it asserts no private goal
  // is claimable on a fresh board.
  { id: 44, group: G.WORKER_FOCUS, icon: 'worker.png', vp: 'vp_5.png', title: 'Overcrowded',
    text: 'Have 3 or more of your own workers on a single non-starter island',
    condition: { metric: 'ownWorkers', op: '>=', value: 3, islandFilter: 'nonStarter' } },
  { id: 45, group: G.WORKER_FOCUS, icon: 'worker.png', vp: 'vp_5.png', title: 'Homebody',
    text: 'Have 5 or more workers on a single starter island',
    condition: { metric: 'ownWorkers', op: '>=', value: 5, islandFilter: 'starter' } },
  // NOTE: the 12-island board only carries TWO large island tiles, so this card
  // is unachievable in 2-3 player games. Flagged for Dean — it is board data,
  // not something the card can fix.
  { id: 46, group: G.WORKER_FOCUS, icon: 'worker.png', vp: 'vp_8.png', title: 'Explorer',
    text: 'Have workers on at least 3 large islands simultaneously',
    condition: { metric: 'ownWorkers', op: '>=', value: 1, onIslands: 3, islandFilter: 'large' } },

  // --- Mixed (the easy 3 VP cards) ---
  { id: 47, group: G.MIXED, icon: 'bridge.png', vp: 'vp_3.png', title: 'First Steps',
    text: 'Have bridges connecting to 3 different islands',
    condition: { metric: 'bridgeIslands', op: '>=', value: 3 } },
  { id: 48, group: G.MIXED, icon: 'pagoda.png', vp: 'vp_3.png', title: 'Rising Sun',
    text: 'Have a pagoda at level 2 or higher on any island',
    condition: { metric: 'pagodaHeight', op: '>=', value: 2 } },
  { id: 49, group: G.MIXED, icon: 'worker.png', vp: 'vp_3.png', title: 'Well Travelled',
    text: 'Have workers on 4 different islands simultaneously',
    condition: { metric: 'workerIslands', op: '>=', value: 4 } },
  { id: 50, group: G.MIXED, icon: 'coin.png', vp: 'vp_3.png', title: 'Pocket Money',
    text: 'Have 8 or more coins',
    condition: { metric: 'coins', op: '>=', value: 8 } },
];

/** Pull the VP value out of an artwork filename, e.g. 'vp_10.png' -> 10 */
function parseVpImage(filename) {
  const match = /vp_(\d+)\.png$/.exec(filename || '');
  if (!match) {
    throw new Error(`Cannot parse VP from artwork filename: ${filename}`);
  }
  return parseInt(match[1], 10);
}

export const PRIVATE_GOALS = PRIVATE_GOAL_DATA.map(card => ({
  id: card.id,
  title: card.title,
  text: card.text,
  vp: parseVpImage(card.vp),
  group: card.group,
  icon: card.icon,
  condition: card.condition,
}));

// Fisher-Yates shuffle on a copy, using an injectable rng for testability
function shuffled(items, rng = Math.random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Initialize the public goal stacks for a game.
 * The board has PUBLIC_GOAL_SLOTS (4) slots, so 4 of the 6 goal groups are
 * randomly chosen (§3.5).
 *
 * R4: reward tiles are NOT a rule. Completing a public goal awards only the VP
 * printed on the card -- there is no extra tile bonus, so no `rewardTile` key.
 *
 * rng: optional function returning 0..1 (seedable in tests).
 */
export function createPublicGoalStacks(rng = Math.random) {
  const groups = shuffled(PUBLIC_GOAL_STACKS, rng).slice(0, PUBLIC_GOAL_SLOTS);

  return groups.map(stack => ({
    type: stack.type,
    name: stack.name,
    text: stack.text,
    cards: stack.cards.map(card => ({ ...card, condition: { ...card.condition } })),
    completed: [],            // Cards completed in this game
  }));
}

/**
 * RACE MODE PRIVATE DECK
 * ----------------------
 * In race mode three private cards duplicate a race goal outright and are taken
 * out of the deck: #22 Size Collector (= Three Shrines), #23 Double Towers
 * (= Sister Pagodas) and #46 Explorer (= Grand Tour).
 *
 * #33 Goal Achiever ("Claim at least 3 public goal cards") cannot work in race
 * mode - there are only 4 cards and each pays a worker - so it is replaced by a
 * race version that rewards being FIRST: holding space 0 on 2 race goals.
 *
 * Classic mode deals PRIVATE_GOALS exactly as before.
 */
export const RACE_MODE_EXCLUDED_PRIVATE_GOAL_IDS = Object.freeze([22, 23, 46]);

export const RACE_GOAL_ACHIEVER = Object.freeze({
  ...PRIVATE_GOALS.find(card => card.id === 33),
  text: 'Have your worker on the top space of 2 public goals',
  vp: 8,
  condition: Object.freeze({ metric: 'raceGoalTopSpaces', op: '>=', value: 2 }),
});

/** The private goal deck for a goal mode, unshuffled. Fresh card copies. */
export function getPrivateGoalDeck(goalMode = GOAL_MODES.CLASSIC) {
  if (goalMode !== GOAL_MODES.RACE) return PRIVATE_GOALS.map(card => ({ ...card }));
  return PRIVATE_GOALS
    .filter(card => !RACE_MODE_EXCLUDED_PRIVATE_GOAL_IDS.includes(card.id))
    .map(card => (card.id === 33
      ? { ...RACE_GOAL_ACHIEVER, condition: { ...RACE_GOAL_ACHIEVER.condition } }
      : { ...card }));
}

/**
 * Deal PRIVATE_GOALS_PER_PLAYER private goals to each player.
 * Returns { playerGoals: [[card, card], ...], remaining: [card, ...] }.
 * `remaining` becomes the draw deck for the `PG` water-bonus tiles, so in race
 * mode it is drawn from the filtered race deck too.
 *
 * goalMode: GOAL_MODES.CLASSIC (default - the full 50-card deck, dealt exactly
 * as it always has been) or GOAL_MODES.RACE (see getPrivateGoalDeck).
 */
export function dealPrivateGoals(playerCount, rng = Math.random, goalMode = GOAL_MODES.CLASSIC) {
  const goalsPerPlayer = PRIVATE_GOALS_PER_PLAYER;
  const totalNeeded = playerCount * goalsPerPlayer;
  const source = goalMode === GOAL_MODES.RACE ? getPrivateGoalDeck(goalMode) : PRIVATE_GOALS;

  // Never deal `undefined` — an under-sized deck is a data bug, not a game state
  if (source.length < totalNeeded) {
    throw new Error(
      `Private goal deck too small: ${playerCount} players need ${totalNeeded} cards ` +
      `(${goalsPerPlayer} each) but only ${source.length} exist`
    );
  }

  const deck = shuffled(source, rng).map(card => ({ ...card }));

  return {
    playerGoals: Array.from({ length: playerCount }, (_, i) =>
      deck.slice(i * goalsPerPlayer, (i + 1) * goalsPerPlayer)
    ),
    remaining: deck.slice(totalNeeded),
  };
}
