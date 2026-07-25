/**
 * Game rules, constants, and card definitions
 */

// Player colors
export const PLAYER_COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];

// Starting resources (from user input)
export const STARTING_RESOURCES = {
  coins: 5,
  fish: 3,
  workerOnBoard: 4,     // 2 on each starter island (one per starter)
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
export const ISLAND_SIZES = {
  small: { vpPerPiece: 1, workerCap: 4, minFestivalHeight: 1 },
  medium: { vpPerPiece: 3, workerCap: 5, minFestivalHeight: 3 },
  large: { vpPerPiece: 5, workerCap: 6, minFestivalHeight: 5 },
};

/**
 * Lucky Fish costs, in coins (R1). Indexed by how many fish THAT PLAYER has
 * already placed in the Palace: their 1st fish costs 3, their 2nd 5, their 3rd 7.
 * The track is per-player, not a shared 3-slot strip on the board -- see
 * `player.fishPlaced`.
 */
export const LUCKY_FISH_COSTS = [3, 5, 7];

/**
 * Crow mechanics (R2, §7.3).
 * You may only take the Crow with 4+ VP, and you pay 4 VP EVERY time you take it
 * (not just the first). While you hold it you collect 2 coins at the start of
 * each of your turns, and you lose 10 VP if you still hold it at game end.
 * There is no buyback -- the Crow only leaves you when another player takes it.
 */
export const CROW = {
  entryRequirement: 4,     // must have >= 4 VP to take it
  takeCost: 4,             // -4 VP charged on EVERY take
  incomePerTurn: 2,        // +2 coins at the start of each of your turns
  endGamePenalty: 10,      // -10 VP if holding at game end
};

// Maximum bridges any single island pair may carry (B10, §5.1)
export const MAX_BRIDGES_PER_CONNECTION = 3;

// Festival scoring
export const FESTIVAL = {
  fireflyBonusPerWorker: 2,  // 2 VP per adjacent worker
};

// Longest chain bonus
export const LONGEST_CHAIN_BONUS = 15;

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
  { id: 26, group: G.ECONOMIC, icon: 'palace.png', vp: 'vp_5.png', title: 'Palace Patron',
    text: 'Gain back 3 fish after a Festival.',
    condition: { metric: 'eventFlag', op: '>=', value: 1, flag: 'fishRestoredToThree' } },
  { id: 27, group: G.ECONOMIC, icon: 'festival.png', vp: 'vp_8.png', title: 'Festival Fortune',
    text: 'Score if you start a Festival on an island with 3+ opponent meeples on it',
    condition: { metric: 'eventFlag', op: '>=', value: 1, flag: 'festivalWith3PlusOpponents' } },
  // "In the Palace" = fish you have spent on the Lucky Fish track. The track is
  // per-player (R1), so this is `player.fishPlaced >= 3` -- all 3 of your own
  // fish spent (they come back when you have a worker at a festival).
  { id: 28, group: G.ECONOMIC, icon: 'bonus_action.png', vp: 'vp_7.png', title: 'Fishy',
    text: 'Have all 3 fish in the Palace',
    condition: { metric: 'luckyFishSlots', op: '>=', value: 3 } },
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
  { id: 44, group: G.WORKER_FOCUS, icon: 'worker.png', vp: 'vp_5.png', title: 'Overcrowded',
    text: 'Have 3 or more of your own workers on a single island',
    condition: { metric: 'ownWorkers', op: '>=', value: 3 } },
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
