/**
 * Game rules, constants, and card definitions
 */

// Player colors
export const PLAYER_COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];

// Starting resources (from user input)
export const STARTING_RESOURCES = {
  // BAL-1 was a turn-order compensation — 4 coins for the first player, one
  // more for each later seat — and it is REVERTED (Dean, 26 July 2026). The
  // gradient it corrected for (P0 42% / P1 25% / P2 20% / P3 13% over 60
  // 4-player games) was measured before the bots could use either side action
  // in §7.3-§7.4. Completing that AI, and BAL-4a cutting the value of grabbing
  // the best island first, removed the gradient on their own: isolated on the
  // current build, flat coins give 30 / 28 / 20 / 22 while the ladder gave
  // 10 / 28 / 32 / 30 — it inverted turn order rather than levelling it.
  coins: 5,
  /**
   * Extra starting coins per seat position after the first. Zero = every player
   * starts with the same purse. Kept as a hook because turn-order compensation
   * may be wanted again once there is human playtest data; createGame() already
   * reads it, and a step of 0 is a no-op.
   */
  coinsPerSeatStep: 0,
  /**
   * Lucky Fish each player starts with. `player.fishMax` is seeded from it and a
   * festival refills to `fishMax` rather than to this constant.
   *
   * BAL-17 deleted the only rule that ever moved `fishMax`, so it is now
   * permanently equal to this number — see the note on `fishMax` in createGame()
   * for why the indirection is kept anyway. Read `player.fishMax` for "how many
   * fish does this player own"; this is only ever the setup value.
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
export const MAIN_ACTIONS = {
  BUILD_BRIDGE: 'bridge',
  BUILD_PAGODA: 'pagoda',
  HOLD_FESTIVAL: 'festival',
  MOVE_3: 'move3',
  // BAL-19 (§5.5): take PROSPERITY.coins and nothing else with your main
  // action. The side action is untouched — see prosperity() in game.js.
  PROSPERITY: 'prosperity',
};

// Side actions
export const SIDE_ACTIONS = {
  COMPLETE_GOAL: 'goal',
  LUCKY_FISH: 'fish',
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
 * BAL-19 (Dean, 26 July 2026): TAKE COINS (§5.5) — the fifth Main Action.
 *
 * As your MAIN ACTION, take this many coins and do nothing else with it. Your
 * SIDE ACTION is unaffected: you may still complete a goal or spend a Lucky Fish
 * in the same turn, exactly as normal.
 *
 * This replaces BAL-17's "discard a private goal for £3", which is deleted. That
 * rule worked as an economy fix — destitution halved — but it turned the private
 * goal deck into a coin faucet: four cards were binned for every one completed,
 * 64% of bins happened in the first quarter of the game, and private goals fell
 * to 4.8% of all VP. It was the standard opening, not a rescue.
 *
 * Two properties this has and the bin did not:
 *
 *   - it COSTS THE WHOLE MAIN ACTION, so there is a real price. The bin was free,
 *     which is precisely why every player took it on turn one.
 *   - it is INFINITE. The bin could run dry — an empty hand plus an empty purse
 *     on 10.4% of two-player turns — and a dry valve is why roughly 1% of games
 *     could not reach an end trigger at all. Measured over 1,400 games with this
 *     rule instead: zero unfinished games, at every price tested.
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
  // BAL-23 (Dean, 26 July 2026): back to 2 VP per worker, reversing BAL-4.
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
  fireflyBonusPerWorker: 2,  // 2 VP per adjacent worker
};

/**
 * Flat bonus for holding the LARGEST island group of all, ties included (§9.9).
 *
 * An object rather than a bare number so `sim.mjs --probe-longest=N` can re-price
 * it at runtime and run both arms the same day. It was a `const` binding until
 * 26 July 2026, which meant each module bound the value at import and no probe
 * could reach it - the same trap GOAL_DISCARD_COINS fell into. Read
 * `LONGEST_CHAIN.bonus`, never a copy.
 *
 * This is the one WINNER-TAKES-ALL term in end-game scoring: the reward ladder
 * beside it pays every player something, but this pays exactly one. That makes it
 * the first thing to look at for blowouts - measured, shrinking the LADDER makes
 * blowouts worse (42% -> 47%), because the ladder is what pays a trailing player.
 */
export const LONGEST_CHAIN = { bonus: 15 };

/** @deprecated read LONGEST_CHAIN.bonus - kept so old scratch harnesses import. */
export const LONGEST_CHAIN_BONUS = LONGEST_CHAIN.bonus;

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
 * Deal PRIVATE_GOALS_PER_PLAYER private goals to each player.
 * Returns { playerGoals: [[card, card], ...], remaining: [card, ...] }.
 * `remaining` becomes the draw deck for the `PG` water-bonus tiles.
 */
export function dealPrivateGoals(playerCount, rng = Math.random) {
  const goalsPerPlayer = PRIVATE_GOALS_PER_PLAYER;
  const totalNeeded = playerCount * goalsPerPlayer;

  // Never deal `undefined` — an under-sized deck is a data bug, not a game state
  if (PRIVATE_GOALS.length < totalNeeded) {
    throw new Error(
      `Private goal deck too small: ${playerCount} players need ${totalNeeded} cards ` +
      `(${goalsPerPlayer} each) but only ${PRIVATE_GOALS.length} exist`
    );
  }

  const deck = shuffled(PRIVATE_GOALS, rng).map(card => ({ ...card }));

  return {
    playerGoals: Array.from({ length: playerCount }, (_, i) =>
      deck.slice(i * goalsPerPlayer, (i + 1) * goalsPerPlayer)
    ),
    remaining: deck.slice(totalNeeded),
  };
}
