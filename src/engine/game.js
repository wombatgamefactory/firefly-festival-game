/**
 * Core game engine for Firefly Festival
 * Pure functions - no DOM references, fully testable
 */

import { BOARD_12, BOARD_18, getIsland, getWaterBonus, getStarterIslands, chooseStarterIslands, createIslandTileDeck, assignIslandTiles } from './boards.js';
import { attachStats, emit, EV, getStats } from './statsCollector.js';
import {
  PLAYER_COLORS,
  STARTING_RESOURCES,
  BOARD_FOR_PLAYER_COUNT,
  SORIN_BY_PLAYER_COUNT,
  GAME_PHASES,
  MAIN_ACTIONS,
  SIDE_ACTIONS,
  ISLAND_SIZES,
  LUCKY_FISH_COSTS,
  PROSPERITY,
  MAX_BRIDGES_PER_CONNECTION,
  FESTIVAL,
  festivalSorinBonus,
  createPublicGoalStacks,
  dealPrivateGoals,
  GOAL_MODES,
  dealRaceGoals,
  getRaceGoalPayouts,
} from './rules.js';
import { randomiseWaterRewards } from './water-bonuses.js';
import { applyEndGameBonuses } from './scoring.js';
import { checkGoalCondition } from './goal-conditions.js';
import { getMove3BlockReason, getIslandWorkerCap, countAllWorkersOnIsland } from './movement.js';

/**
 * PENDING-ACTION FLAGS (gameState.turnState)
 * -----------------------------------------
 * Some effects award a follow-up the engine cannot resolve on its own, because
 * they need a choice from the player (where to put the floor, which worker to
 * move, which island to recruit onto). The engine records the entitlement as a
 * flag on turnState; the UI is responsible for prompting for it and then
 * calling the matching engine function. Every flag is a plain JSON value so it
 * survives the undo system's JSON.parse(JSON.stringify(...)) round-trip, and
 * every flag is cleared by endTurn() whether or not the UI honoured it.
 *
 *   pendingStartIslandRecruit  number  workers owed that must be placed on one of
 *                                      the two START islands, player's choice per
 *                                      worker (0 = none). Set by whatever part of
 *                                      a `recruit` pagoda tile reward would not
 *                                      fit within its own island's worker cap
 *                                      (R7, R12). Private goals no longer recruit
 *                                      at all (R11), and BAL-13 deleted the §7.3
 *                                      side action that was the other source.
 *   pendingBridgeRecruit       object  workers owed by a `W` water bonus, which
 *                              |null   must go on one of the two islands the new
 *                                      bridge connects (R7):
 *                                        { count, islands: [fromId, toId] }
 *                                      `count` accumulates if one bridge collects
 *                                      two `W` tiles. null when nothing is owed.
 *   pendingLuckyFishAction     string  spendLuckyFish() has been paid for; this is
 *                              |null   the MAIN_ACTIONS value the player must now
 *                                      perform as their extra main action.
 *
 * A flag is a permission, not a completed effect: nothing is scored or moved
 * until the UI calls back into the engine.
 *
 * R4 deleted the public-goal reward tiles outright, and with them the
 * `pendingFreePagoda` and `pendingMove3` entitlements. `pendingRecruit` was
 * renamed to `pendingStartIslandRecruit` so no call site can silently keep the
 * old "place on any island you occupy" behaviour.
 */

/**
 * PER-PLAYER EVENT FLAGS (player.eventFlags)
 * ------------------------------------------
 * Several private goal cards cannot be judged from the board state, because
 * what they reward is a MOMENT rather than a position - "call a festival while
 * you have the fewest workers on the island", "collect two water bonuses with
 * one bridge". By the time the player claims the card the moment has passed and
 * the evidence is gone, so the engine records it as it happens.
 *
 * These are permanent achievements: once true they STAY true, and the counters
 * only ever go up. A player who earns the moment has scored it and may claim the
 * matching card at any later point. Nothing here is ever cleared - not by
 * endTurn(), not by a later festival - which is deliberate.
 *
 * Every value is a plain boolean or number, so the whole object survives the
 * undo system's JSON.parse(JSON.stringify(...)) round-trip. Initialised for
 * every player in createGame().
 *
 *   festivalsCalled            number   festivals this player has called
 *   festivalWithFewestWorkers  boolean  called a festival while having the
 *                                       fewest workers on it of any player
 *                                       present (ties count; requires at least
 *                                       one other player present)
 *   festivalAlone              boolean  called a festival with no other player's
 *                                       workers on the island
 *   festivalWith3PlusOpponents boolean  called a festival on an island holding
 *                                       3+ opponent workers in total
 *   festivalInvited2Islands    boolean  called a festival with workers present
 *                                       on 2+ distinct islands exactly one
 *                                       bridge away
 *   fishRestored               boolean  actually gained at least one fish back at
 *                                       a festival. Was `fishRestoredToThree`
 *                                       until BAL-13, which made a player's
 *                                       maximum their own (`fishMax`) rather
 *                                       than a literal 3 — the test was never
 *                                       "up to three", only "did you gain any".
 *   twoWaterBonusesOneBridge   boolean  a single bridge build collected 2+
 *                                       water bonuses
 *   publicGoalsClaimed         number   public goal cards this player has claimed
 *
 * Setting them is this file's job; JUDGING the cards is goal-conditions.js's.
 */

/** A fresh set of event flags — see the comment block above. */
function createEventFlags() {
  return {
    festivalsCalled: 0,
    festivalWithFewestWorkers: false,
    festivalAlone: false,
    festivalWith3PlusOpponents: false,
    festivalInvited2Islands: false,
    fishRestored: false,
    twoWaterBonusesOneBridge: false,
    publicGoalsClaimed: 0,
  };
}

/**
 * Create a new game with the given player configurations
 * playerConfigs = [{ isHuman, name, color, aiDifficulty }, ...]
 * options = { randomiseWaterRewards, rng, goalMode } -- setup-screen toggles
 *
 * goalMode: GOAL_MODES.CLASSIC ('classic', the default when absent) deals the
 * four public goal ladder stacks; GOAL_MODES.RACE ('race') deals four race goal
 * cards into `gameState.raceGoals` instead and leaves `publicGoalStacks` empty.
 * See GOAL_MODES in rules.js and claimRaceGoal() below.
 */
export function createGame(playerConfigs, boardConfig = null, options = {}) {
  const playerCount = playerConfigs.length;

  const goalMode = options.goalMode ?? GOAL_MODES.CLASSIC;
  if (!Object.values(GOAL_MODES).includes(goalMode)) {
    throw new Error(`Unknown goalMode "${goalMode}" (expected ${Object.values(GOAL_MODES).join(' or ')})`);
  }
  const raceMode = goalMode === GOAL_MODES.RACE;

  // Select board if not provided
  if (!boardConfig) {
    const boardName = BOARD_FOR_PLAYER_COUNT[playerCount];
    boardConfig = boardName === '12-island' ? BOARD_12 : BOARD_18;
  }

  // Setup option: shuffle which reward sits on each water cell (the cells
  // themselves are fixed). COPY the board -- BOARD_12/BOARD_18 are module-level
  // constants shared by every game in the tab, so randomising in place would
  // leak into the next game and into the printed layout the tests assert on.
  if (options.randomiseWaterRewards) {
    boardConfig = {
      ...boardConfig,
      waterBonuses: randomiseWaterRewards(boardConfig.waterBonuses, options.rng ?? Math.random),
    };
  }

  // BAL-8: draw the starter island(s) — one on the small board, two on the big
  // one — from the same pool as every other island, rather than using two fixed
  // printed corners. Returns a COPY, for the same reason the water shuffle does.
  //
  // This must run BEFORE the tile deck is dealt: assignIslandTiles() gives a
  // tile to every non-starter island, so which islands are starters decides how
  // many tiles are needed.
  boardConfig = chooseStarterIslands(boardConfig, options.rng ?? Math.random);

  // Create and shuffle island tile deck
  const tileDecks = createIslandTileDeck(boardConfig.name);
  const islandAssignments = assignIslandTiles(boardConfig, tileDecks);

  // Initialize islands with their assigned tiles
  const islands = {};
  for (const island of boardConfig.islands) {
    const assignment = islandAssignments[island.id];
    islands[island.id] = {
      id: island.id,
      x: island.x,
      y: island.y,
      // board islands only carry isStarter on the starters; coerce so the key
      // is not `undefined` (JSON.stringify drops undefined keys entirely, so
      // the field would vanish from the state on every undo snapshot)
      isStarter: island.isStarter === true,
      tile: {
        isStarter: assignment.isStarter,
        size: assignment.size || null,
        vp: assignment.vp,
        image: assignment.image,
        // R8: the pagoda reward is printed on the tile art, so it has to travel
        // with the tile. `?? null` because starter islands carry no reward and
        // JSON.stringify would drop an `undefined` key on the first undo
        // snapshot, leaving buildPagoda() reading a field that vanished.
        reward: assignment.reward ?? null,
      },
      pagoda: {
        floors: [],      // Array of { playerId }
        sorinCapped: false,
      },
      workers: {},       // playerId -> count
    };
  }

  // Deal private goals; whatever is left over is the draw deck used by the
  // `PG` water-bonus tiles (see collectWaterBonus)
  //
  // Classic deals exactly as it always has (unseeded call, full deck). Race mode
  // deals the filtered race deck (see getPrivateGoalDeck in rules.js) with the
  // injected rng, so a seeded race game is repeatable.
  const { playerGoals, remaining: remainingPrivateGoals } = raceMode
    ? dealPrivateGoals(playerCount, options.rng ?? Math.random, GOAL_MODES.RACE)
    : dealPrivateGoals(playerCount);

  // --- Seat compensation (BAL-9 + BAL-28) ----------------------------------
  //
  // Turn order is compensated with EXACTLY ONE currency, chosen by board side,
  // and the two are never combined:
  //
  //   1 starter island  (12-island board, 2-3 players) -> WORKER progression
  //                     (BAL-9): 3 / 4 / 5 by seat, flat coins.
  //   2 starter islands (18-island board, 4-6 players) -> COIN ladder (BAL-28):
  //                     +2 coins per seat, flat 4 workers.
  //
  // Measured 7 Aug 2026, 3,000 jittered games per arm. The reason it is one or
  // the other rather than a single rule is that the two boards need different
  // DOSES, and a worker is too coarse a unit to express the dose the big board
  // wants. On the 18-island side the compensation needed is worth about two
  // coins per seat; the nearest whole worker overshoots it. Forcing the worker
  // progression on there gives 17/21/29/32 at four players — a mirror image of
  // the 33/28/21/18 it was meant to correct. Stacking coins on top of the small
  // board's worker ladder overshoots the same way (3p: 29/34/37).
  //
  // See BAL-28 in balance-changes.md for the full table.
  const starterIslands = getStarterIslands(boardConfig);
  const useWorkerProgression =
    starterIslands.length === 1 || STARTING_RESOURCES.forceSeatProgression;
  // `forceSeatCoins` is the probe escape hatch — without it `--probe-coinstep`
  // would silently do nothing on the 12-island board and the measurement would
  // be wrong rather than merely noisy.
  const coinsPerSeatStep =
    (!useWorkerProgression || STARTING_RESOURCES.forceSeatCoins)
      ? STARTING_RESOURCES.coinsPerSeatStep
      : 0;

  // Initialize players
  const players = playerConfigs.map((config, idx) => ({
    id: idx,
    name: config.name,
    isHuman: config.isHuman,
    color: config.color || PLAYER_COLORS[idx],
    aiDifficulty: config.aiDifficulty || 'easy',
    // BAL-28: seat 0 gets the base purse, each later seat `coinsPerSeatStep`
    // more. `idx` IS the seat: playerConfigs arrives in turn order and the
    // starting player is index 0. Zero on the board that pays in workers.
    coins: STARTING_RESOURCES.coins + idx * coinsPerSeatStep,
    fish: STARTING_RESOURCES.fish,
    /**
     * How many fish this player OWNS. A festival refills to this, not to
     * STARTING_RESOURCES.fish.
     *
     * BAL-17: nothing decrements this any more — the fish sacrifice that used to
     * (BAL-13, §7.4 option 2) is deleted — so it is permanently
     * STARTING_RESOURCES.fish. It is KEPT deliberately rather than inlined,
     * because private goals #26 Palace Patron ("Gain back all of your fish after
     * a Festival") and #28 Fishy ("Have all of your fish in the Palace") are
     * worded against the player's own supply, and `allFishInPalace` plus the
     * festival refill below read this field. All three are correct as written and
     * robust to any future change in the fish count; hard-coding a 3 in their
     * place would be churn for no gain.
     */
    fishMax: STARTING_RESOURCES.fish,
    // R1: the Lucky Fish price track is PER PLAYER. This counts how many of this
    // player's own fish are currently in the Palace, and indexes
    // LUCKY_FISH_COSTS (3/5/7). Reset to 0 for everyone present at a festival.
    //
    // BAL-29: PALACE FISH ONLY. Fish on the Prosperity area are counted by
    // `fishProsperity` below and never touch this, so taking Prosperity does not
    // make the next Palace fish dearer and does not satisfy private goal #28
    // Fishy ("all of your fish in the Palace").
    fishPlaced: 0,
    /**
     * BAL-29: how many of this player's fish are on the board's PROSPERITY AREA
     * — the second fish destination, which pays 3 coins instead of charging for
     * a main action. Reset to 0 for everyone present at a festival, exactly like
     * `fishPlaced`, because a festival returns ALL of a player's fish wherever
     * they were sitting.
     *
     * A separate counter rather than a shared one: the two areas have separate
     * price tracks by design (see PROSPERITY in rules.js), and the standing
     * invariant is now `fish + fishPlaced + fishProsperity === fishMax`.
     */
    fishProsperity: 0,
    score: 0,
    pagodaFloorsRemaining: STARTING_RESOURCES.pagodaFloors,
    workersInPersonalSupply: STARTING_RESOURCES.workersInSupply,
    bridgeTokensRemaining: STARTING_RESOURCES.bridgeTokens,
    privateGoals: playerGoals[idx] || [],
    privateGoalsCompleted: [],
    // Event-triggered private goals — see the comment block above createGame()
    eventFlags: createEventFlags(),
    // Race mode: workers this player has paid onto race goal cards. They are on
    // no island and in no supply, so nothing else counts them. Invariant:
    // workers on islands + workersInPersonalSupply + workersOnGoals = 12.
    // Always 0 in classic mode.
    workersOnGoals: 0,
  }));

  // Place starting workers on the starter islands.
  //
  // These do NOT come out of the personal supply: STARTING_RESOURCES splits the
  // 12 workers a player owns into `workerOnBoard: 4` and `workersInSupply: 8`, so
  // the 8 is already what is left AFTER this placement. Subtracting here as well
  // double-counted it and started everybody on 4 in supply instead of 8 — which
  // showed up as a player running out of workers a couple of recruits in.
  //
  // Every player places 2 workers on each starter island.
  //
  // Two alternative openings were built and measured as turn-order
  // compensation, and BOTH are reverted (Dean, 26 July 2026):
  //   BAL-7   separate corners, 4+0 / 0+4 — cut the first-player rate 68% -> 58%,
  //           but opponents' share of festival VP fell 22% -> 17% and blowouts
  //           rose 36% -> 42%. It bought fairness by removing interaction.
  //   BAL-7a  asymmetric 1+1 / 1+2 — kept interaction (23%) but barely moved
  //           turn order (59%) and left only 18% of games inside 10%.
  // The measured winner was a third option (2+2 against 2+3, keeping full board
  // presence and giving seat 2 a fifth worker: 57%, 35% blowouts, 31% close
  // games) — recorded in balance-changes.md if turn-order work resumes.
  // BAL-9: the worker progression by seat — the starting player places
  // `startWorkersFirstSeat`, and each seat after them places one more. This is
  // the whole of the turn-order compensation. Whatever is not placed waits in
  // the personal supply, so a player always owns workerOnBoard +
  // workersInSupply workers in total, whichever seat they are in.
  //
  // It applies ONLY on a board with a single starter island — the 12-island
  // board, so 2 and 3 players. The two-starter board is compensated in COINS
  // instead (BAL-28); see the seat-compensation block above createGame's player
  // map for why, and never turn both on at once.
  //
  // The dilution reasoning still holds: with two starters, extra workers split
  // across both islands and buy less presence on either. What has NOT held is
  // the arithmetic that used to be quoted here — "flat 4/4/4/4 gives 28/26/23/24
  // and 3/4/5/6 gives 43/22/20/14", measured 26 July 2026. Re-measured 7 August
  // over 3,000 jittered games per arm, flat gives **33/28/21/18** and 3/4/5/6
  // gives **17/21/29/32** — the progression now overshoots in the opposite
  // direction, and the flat baseline it was compared against is itself broken.
  // BAL-25's sixteen extra connections on that map are the likeliest cause.
  // Do not trust a seat measurement taken before 1 August 2026.
  for (let i = 0; i < playerCount; i++) {
    const toPlace = useWorkerProgression
      ? STARTING_RESOURCES.startWorkersFirstSeat + i
      : STARTING_RESOURCES.workerOnBoard;

    // Spread as evenly as the count allows; any remainder goes on the first
    // starter, so 3 workers over 2 starters is 2 and 1 rather than a fraction.
    let remaining = toPlace;
    starterIslands.forEach((starterIsland, slot) => {
      const share = Math.ceil(remaining / (starterIslands.length - slot));
      islands[starterIsland.id].workers[i] = share;
      remaining -= share;
    });

    players[i].workersInPersonalSupply =
      STARTING_RESOURCES.workerOnBoard + STARTING_RESOURCES.workersInSupply - toPlace;
  }

  // Create public goal stacks (classic) or deal the race goals (race). Race
  // mode leaves publicGoalStacks EMPTY - and an empty array makes
  // `publicGoalStacks.every(...)` vacuously true, which is why every engine
  // reader of it checks isRaceMode() first.
  const publicGoalStacks = raceMode ? [] : createPublicGoalStacks();
  const raceGoals = raceMode ? dealRaceGoals(options.rng ?? Math.random) : [];

  const gameState = {
    board: boardConfig,
    islands,
    bridges: [],                      // { id, connectionId, ownerId }
    players,
    currentPlayerIndex: 0,
    gamePhase: GAME_PHASES.ACTION,    // Start with action phase (setup already done)
    turnState: {
      mainActionDone: false,
      sideActionDone: false,
      selectedAction: null,
      pendingBridgeSelection: null,   // { from, to } for multi-step bridge placement
      // Pending-action flags — see the comment block above createGame()
      pendingStartIslandRecruit: 0,   // R7 — workers owed, must go to a start island
      pendingBridgeRecruit: null,     // R7 — { count, islands: [fromId, toId] } or null
      pendingLuckyFishAction: null,   // set by spendLuckyFish()
    },
    goalMode,                         // 'classic' | 'race' — see GOAL_MODES in rules.js
    publicGoalStacks,                 // classic only; [] in race mode
    // Race only; [] in classic. Each card is a RACE_GOALS entry plus
    // `claims: [{ playerId, vp, space }]`, space 0 = first claimant (12 VP).
    raceGoals,
    availablePrivateGoals: remainingPrivateGoals,  // draw deck for `PG` water tiles
    // B5: the Sorin supply scales with the PLAYER COUNT (§3.13), not with the
    // board — the board configs deliberately carry no `sorinCount`.
    //
    // BAL-27: this is a CLOCK, not a stock. Emptying it starts the end of the
    // game, but it never stops a festival: once it is at zero a festival takes
    // its seal from an unlimited reserve (`sorinFromReserve`) instead.
    sorinSupply: SORIN_BY_PLAYER_COUNT[playerCount] ?? SORIN_BY_PLAYER_COUNT[2],
    // BAL-27: seals taken from the reserve after the supply emptied. Purely a
    // record — nothing reads it as a limit, because there is no limit.
    sorinFromReserve: 0,
    // Festivals held by ANYONE this game. Indexes FESTIVAL.sorinBonusLadder, so
    // it is the table's shared position on the Sōrin Bonus track, not a stat.
    // Kept separate from `sorinSupply` rather than derived from it: the supply
    // stops decrementing at zero (see holdFestival step 1) while this keeps
    // counting, and a bonus that silently climbed back up the ladder once the
    // supply bottomed out would be a scoring bug in the last round of the game.
    festivalsHeld: 0,
    turnCount: 0,
    endGameTriggered: false,          // an end condition has fired; the round is being played out
    // BAL-27: table turns still owed once a trigger has fired, counting the turn
    // it fired on. Set by checkEndGame(), counted down by endTurn(). null until
    // a trigger fires. This is what makes the game end on a whole round rather
    // than on whoever happened to trip the trigger.
    finalTurnsRemaining: null,
    gameOver: false,
    gameOverReason: null,             // 'sorin' | 'pagoda' | 'goals'
    finalScoresApplied: false,        // guards calculateFinalScores against running twice
  };

  // Optional design-analysis collector (stats-bot.md Step 3). Held in a WeakMap
  // by statsCollector.js, NOT as a property, so it is invisible to the undo
  // system's JSON round-trip and to bug-report-capture's structuredClone. The
  // UI never passes one; harnesses do.
  //
  // It rides in `options` rather than as a second positional argument because
  // that slot is already `boardConfig`.
  attachStats(gameState, options.stats);
  // Sample the opening purse. Without this the peak is only ever measured after
  // the first coin MOVES, and at two players the starting hand is a meaningful
  // share of everything anyone ever holds.
  if (options.stats) options.stats.sampleCoins(gameState.players.map(p => [p.id, p.coins]));

  return gameState;
}

/**
 * Build a bridge on a connection
 * connectionId: the connection to build on
 * workerMovements: optional array of { from, to, workerId } for moving workers across the new bridge
 * cells: optional array of { x, y } cells occupied by the bridge. If omitted, the
 *        engine picks the first unobstructed lane itself (see getBridgeCells) —
 *        a bridge always occupies water, so it can never be built for free.
 *
 * Nothing is mutated until every validation has passed, so a rejected build
 * leaves the game state exactly as it was.
 */
export function buildBridge(gameState, connectionId, workerMovements = [], cells = []) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const connection = getConnection(gameState, connectionId);

  if (!connection) {
    throw new Error('Invalid connection ID');
  }

  // B10 (§5.1): an island pair may carry at most 3 bridges. Checked before the
  // geometry, because a bridge with no `cells` recorded (bots, scripted play,
  // test fixtures) leaves lanes looking free and would otherwise slip past.
  const bridgesHere = gameState.bridges.filter(b => b.connectionId === connectionId).length;
  if (bridgesHere >= MAX_BRIDGES_PER_CONNECTION) {
    throw new Error(
      `${connectionId} already carries the maximum of ${MAX_BRIDGES_PER_CONNECTION} bridges`
    );
  }

  // No cells supplied (bots, scripted play): work out the geometry here rather
  // than letting the bridge cost nothing and skip the occupancy check.
  if (!cells || cells.length === 0) {
    cells = getBridgeCells(gameState, connectionId);
    if (!cells) {
      throw new Error(`No unobstructed route for a bridge on ${connectionId}`);
    }
  } else {
    // Cells supplied by the UI, traced from the edge cell the player clicked.
    // They have to BE one of this connection's lanes, because until now the
    // engine took them entirely on trust: any list of cells was accepted, so a
    // UI bug could lay a bridge along a line that was never a legal route —
    // over open water at a diagonal, through a third island, or nowhere near
    // the two islands named by the connection. The engine is the authority on
    // geometry (§5.1), so it checks rather than assumes.
    //
    // Compared as an unordered set: getBridgeLanes() always walks a lane from
    // its lowest row/column upward, while the UI traces outward from whichever
    // edge the player clicked, so the same lane legitimately arrives reversed.
    const asKey = list => list.map(cell => `${cell.x},${cell.y}`).sort().join('|');
    const suppliedKey = asKey(cells);
    const lanes = getBridgeLanes(gameState, connectionId);
    if (!lanes.some(lane => asKey(lane) === suppliedKey)) {
      throw new Error(
        `Those cells are not a straight, island-free route for ${connectionId}`
      );
    }
  }

  // Validate: player has worker on at least one of the two islands
  const fromWorkers = gameState.islands[connection.from].workers[player.id] || 0;
  const toWorkers = gameState.islands[connection.to].workers[player.id] || 0;

  if (fromWorkers === 0 && toWorkers === 0) {
    throw new Error('Must have a worker on one of the two islands to build a bridge');
  }

  // Validate: player has bridge tokens
  if (player.bridgeTokensRemaining <= 0) {
    throw new Error('No bridge tokens remaining');
  }

  // Validate: player can afford the bridge (1 token + 1 coin per cell)
  const cellCount = cells.length;
  if (player.bridgeTokensRemaining < cellCount) {
    throw new Error(`Not enough bridge tokens (need ${cellCount}, have ${player.bridgeTokensRemaining})`);
  }
  if (player.coins < cellCount) {
    throw new Error(`Not enough coins (need ${cellCount}, have ${player.coins})`);
  }

  // Validate: none of the cells are already occupied by a bridge (different
  // players/same player can share a connection, but not a cell). This is also
  // what stops bridges crossing each other - see the note on getValidActions().
  const blocked = cells.find(cell => !isCellFree(gameState, cell));
  if (blocked) {
    throw new Error(`Cannot build bridge through an occupied cell (${blocked.x},${blocked.y})`);
  }

  // Validate every worker movement BEFORE anything is mutated, so a bad
  // movement cannot leave a paid-for bridge with half its workers moved.
  const plannedMoves = planBridgeWorkerMovements(gameState, connection, player.id, workerMovements);

  // Place the bridge with a unique ID (multiple bridges can connect the same islands)
  const bridgeId = `bridge-${player.id}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  gameState.bridges.push({
    id: bridgeId,
    connectionId,
    ownerId: player.id,
    cells: cells,
  });

  // Deduct bridge tokens and coins: 1 token and 1 coin per cell
  player.bridgeTokensRemaining -= cellCount;
  adjustCoins(gameState, player, -cellCount, 'bridgeCells');

  // Collect water bonuses: only if bridge cells are placed exactly on bonus tiles
  let bonusesCollected = 0;
  if (cells && cells.length > 0) {
    for (const cell of cells) {
      const bonus = getWaterBonus(gameState.board, cell.x, cell.y);
      if (bonus) {
        collectWaterBonus(gameState, player, bonus, connection);
        bonusesCollected++;
      }
    }
  }

  // Event flag: two or more water bonuses off ONE bridge — a moment the board
  // state cannot show afterwards. Permanent once earned; see createGame().
  if (bonusesCollected >= 2) {
    player.eventFlags.twoWaterBonusesOneBridge = true;
  }

  // Move workers across the bridge (already validated above)
  for (const move of plannedMoves) {
    const src = gameState.islands[move.from];
    const dst = gameState.islands[move.to];
    src.workers[player.id] = (src.workers[player.id] || 0) - 1;
    dst.workers[player.id] = (dst.workers[player.id] || 0) + 1;
  }

  gameState.turnState.mainActionDone = true;
}

/**
 * Validate the worker movements offered alongside a bridge build
 * Every movement must run along the new bridge, and the player must still have
 * a worker to move at each step. Returns the normalised [{ from, to }, ...] list
 * or throws - it never mutates the game state.
 */
function planBridgeWorkerMovements(gameState, connection, playerId, workerMovements) {
  const available = {
    [connection.from]: gameState.islands[connection.from].workers[playerId] || 0,
    [connection.to]: gameState.islands[connection.to].workers[playerId] || 0,
  };
  const planned = [];

  for (const movement of workerMovements || []) {
    const alongBridge =
      (movement.from === connection.from && movement.to === connection.to) ||
      (movement.from === connection.to && movement.to === connection.from);

    if (!alongBridge) {
      throw new Error(`Worker movement ${movement.from} -> ${movement.to} does not follow this bridge`);
    }
    if (available[movement.from] <= 0) {
      throw new Error(`No worker left on ${movement.from} to move across the bridge`);
    }

    available[movement.from]--;
    available[movement.to]++;
    planned.push({ from: movement.from, to: movement.to });
  }

  return planned;
}

/**
 * Build a pagoda on an island
 */
export function buildPagoda(gameState, islandId) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const island = getIsland(gameState.board, islandId);
  const islandState = gameState.islands[islandId];

  if (!island) {
    throw new Error('Invalid island ID');
  }

  // B4 (§5.2): pagodas may never be built on a start island. The starters are
  // the two shared corners everyone begins on; a pagoda there would be scored by
  // a festival that can never be held.
  if (island.isStarter || islandState.isStarter) {
    throw new Error('Cannot build a pagoda on a start island');
  }

  // Validate: player has worker on the island
  const workerCount = islandState.workers[player.id] || 0;
  if (workerCount === 0) {
    throw new Error('Must have a worker on the island to build a pagoda');
  }

  // Validate: the island has not already hosted a festival. Dean, Q12,
  // 25 July 2026: "After the festival, you also cannot add any more pagodas to
  // the island." `sorinCapped` is set by holdFestival() whether or not a Sorin
  // was left in the supply, so this closes the island either way.
  if (islandState.pagoda.sorinCapped) {
    throw new Error('This island has already hosted a festival - no further pagoda floors (its pagoda is capped)');
  }

  // Validate: pagoda height < 5
  if (islandState.pagoda.floors.length >= 5) {
    throw new Error('Pagoda already at max height (5 floors)');
  }

  // Validate: player has pagoda floors
  if (player.pagodaFloorsRemaining <= 0) {
    throw new Error('No pagoda floors remaining');
  }

  // Add floor
  islandState.pagoda.floors.push({ playerId: player.id });
  player.pagodaFloorsRemaining--;

  // R8: the reward for adding a floor is PRINTED ON THE TILE, not derived from
  // the island's size — two small islands can pay differently. `tile.reward` is
  // copied through by assignIslandTiles()/createGame(); a tile without one (an
  // old save, a hand-built test fixture) simply pays nothing.
  awardPagodaTileReward(gameState, player, islandState.tile.reward, islandId);

  gameState.turnState.mainActionDone = true;

  // Placing your last pagoda floor is an end-game trigger. Check it here so the
  // trigger is attributed to the player who placed it, not to whoever is on turn
  // by the time the UI next calls checkEndGame().
  checkEndGame(gameState);
}

/**
 * Pay out an island tile's printed pagoda reward (R8)
 * Shapes, all plain JSON:
 *   { type: 'coins',       amount: n }  n coins, immediately
 *   { type: 'recruit',     amount: n }  n workers onto THIS island as far as its
 *                                       worker cap allows; any that do not fit
 *                                       are owed to a START island — see below
 *   { type: 'privateGoal', amount: n }  draw n private goal cards, from the same
 *                                       undealt deck the `PG` water tiles use
 * An empty deck is a no-op, not an error: running out of cards is a legal state.
 *
 * R12 (Dean, 26 July 2026) REPLACES the earlier over-cap ruling that the old R8b
 * test locked in. The workers still prefer the island you just built on — but
 * ONLY while there is room. The island's worker cap is now respected (counting
 * every player's workers, as caps always do), and the EXCESS is owed to either
 * start island, the player choosing per worker. So:
 *
 *   room for both  -> both seated here, no prompt, nothing owed
 *   room for one   -> one seated here, one owed on a start island
 *   room for none  -> both owed on a start island
 *
 * Nothing in the game can push an island above its cap any more, which is what
 * the old ruling allowed and this one removes.
 *
 * Workers come from the personal supply, so a short supply seats fewer here. The
 * overflow is counted from the ROOM, not from what the supply could pay for: if
 * the supply ran dry there is nothing left to owe, and startRecruitMode() says so
 * rather than prompting for a worker that does not exist.
 */
function awardPagodaTileReward(gameState, player, reward, islandId) {
  if (!reward || !reward.type) return;

  const amount = reward.amount || 0;

  if (reward.type === 'coins') {
    adjustCoins(gameState, player, amount, 'pagodaReward');
  } else if (reward.type === 'recruit') {
    const island = gameState.islands[islandId];
    const cap = getIslandWorkerCap(gameState, islandId);
    const room = cap === null ? amount : Math.max(0, cap - countAllWorkersOnIsland(island));

    const fits = Math.min(amount, room);
    const seated = Math.max(0, Math.min(fits, player.workersInPersonalSupply));
    if (seated > 0) {
      island.workers[player.id] = (island.workers[player.id] || 0) + seated;
      player.workersInPersonalSupply -= seated;
    }

    const overflow = amount - fits;
    if (overflow > 0) {
      gameState.turnState.pendingStartIslandRecruit =
        (gameState.turnState.pendingStartIslandRecruit || 0) + overflow;
    }
  } else if (reward.type === 'privateGoal') {
    for (let i = 0; i < amount; i++) {
      if (!gameState.availablePrivateGoals || gameState.availablePrivateGoals.length === 0) break;
      player.privateGoals.push(gameState.availablePrivateGoals.shift());
    }
  }
}

/**
 * Resolve the current player's owed recruits WITHOUT asking anyone (R7, R12).
 *
 * The two pending-recruit flags are permissions that only the UI knows how to
 * prompt for, and endTurn() wipes them — so a player with no UI in front of them
 * forfeits the workers. R12 routes part of a medium island's "recruit 2 workers"
 * through the start-island flag whenever that island is short of room, and a bot
 * cannot decline a pagoda tile's printed reward. So the bots call this instead.
 *
 * The choice made here is deliberately dull rather than clever: fill the legal
 * islands in board order, respecting the worker cap (which every recruit obeys
 * again since R12) and the personal supply. Both starters are uncapped, so a
 * start-island recruit only ever fails on an empty supply.
 *
 * Returns the island ids the workers landed on, in placement order — [] when
 * nothing was owed or nothing could be placed.
 */
export function autoPlaceOwedRecruits(gameState) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const turnState = gameState.turnState || {};
  const placedOn = [];

  const place = (count, candidateIds) => {
    for (let i = 0; i < count; i++) {
      if (player.workersInPersonalSupply <= 0) return;

      const target = candidateIds.find(id => {
        const island = gameState.islands[id];
        if (!island) return false;
        const cap = getIslandWorkerCap(gameState, id);
        return cap === null || countAllWorkersOnIsland(island) < cap;
      });
      if (!target) return;

      const island = gameState.islands[target];
      island.workers[player.id] = (island.workers[player.id] || 0) + 1;
      player.workersInPersonalSupply -= 1;
      placedOn.push(target);
    }
  };

  const bridgeRecruit = turnState.pendingBridgeRecruit;
  if (bridgeRecruit && bridgeRecruit.count > 0 && Array.isArray(bridgeRecruit.islands)) {
    place(bridgeRecruit.count, bridgeRecruit.islands.slice());
    gameState.turnState.pendingBridgeRecruit = null;
  }

  if (turnState.pendingStartIslandRecruit > 0) {
    const starters = gameState.board.islands
      .filter(def => gameState.islands[def.id] && gameState.islands[def.id].isStarter)
      .map(def => def.id);
    place(turnState.pendingStartIslandRecruit, starters);
    gameState.turnState.pendingStartIslandRecruit = 0;
  }

  return placedOn;
}

/**
 * Hold a festival on an island
 * This is the most complex action - handles the §5.4 requirements and the
 * scoring for all players
 */
export function holdFestival(gameState, islandId) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const island = getIsland(gameState.board, islandId);
  const islandState = gameState.islands[islandId];

  if (!island) {
    throw new Error('Invalid island ID');
  }

  // Validate: not a starter island
  if (island.isStarter) {
    throw new Error('Cannot hold festival on starter islands');
  }

  // Validate: the island has not already hosted a festival
  //
  // SETTLED RULE (Dean, Q12, 25 July 2026): "yes, only 1 festival. After the
  // festival, you also cannot add any more pagodas to the island."
  // One festival per island, full stop. The festival permanently closes the
  // island to BOTH further festivals (this check) and further pagoda floors
  // (the matching check in buildPagoda()). Without it a single island could be
  // farmed indefinitely - measured, one island hosted six consecutive festivals
  // for 90 VP, drained the whole Sorin supply and ended the game in a handful of
  // turns, collapsing festival timing, the Sorin clock and the "wrecking ball"
  // tactic all at once.
  if (islandState.pagoda.sorinCapped) {
    throw new Error('This island has already hosted a festival (its pagoda is capped with a Sorin)');
  }

  // Validate: player has worker on island
  const playerWorkers = islandState.workers[player.id] || 0;
  if (playerWorkers === 0) {
    throw new Error('Must have a worker on the island to hold a festival');
  }

  // B1 / R9 (§5.4 req. 1): the pagoda must already be at least as tall as the
  // MINIMUM PRINTED ON THE TILE — Small 1, Medium 3, Large 5. A festival is the
  // pay-off for having actually built something here; a bare island cannot host
  // one.
  const pagodaHeight = islandState.pagoda.floors.length;
  const sizeInfo = islandState.tile && islandState.tile.size ? ISLAND_SIZES[islandState.tile.size] : null;
  const minHeight = sizeInfo && typeof sizeInfo.minFestivalHeight === 'number'
    ? sizeInfo.minFestivalHeight
    : 0;
  if (pagodaHeight < minHeight) {
    throw new Error(
      `Pagoda is ${pagodaHeight} floor(s); this ${islandState.tile.size} island needs a minimum height of ${minHeight}`
    );
  }

  // B2 (§5.4 req. 2): the island must be served by at least as many BRIDGES as
  // the pagoda is tall.
  //
  // Dean, 26 July 2026: individual BRIDGE PIECES, and the length of each is
  // irrelevant — a 4-cell bridge counts once, exactly as a 1-cell bridge does.
  // Two bridges stacked on the same island pair (B10 allows up to 3) count as
  // TWO, so doubling up a crossing is a legitimate way to legalise a taller
  // pagoda. Every owner counts: it is a statement about the island, not about
  // the caller. (This reverses the 25 July reading, which counted distinct
  // neighbouring islands.)
  const bridgeCount = countBridgesOnIsland(gameState, islandId);
  if (bridgeCount < pagodaHeight) {
    throw new Error(
      `Pagoda is ${pagodaHeight} floor(s) but only ${bridgeCount} bridge(s) ` +
      `touch this island - it needs at least ${pagodaHeight}`
    );
  }

  // BAL-18 (Dean, 26 July 2026): the FOURTH requirement — you must lead on
  // pieces (ties allowed) — is GONE. A festival now needs only the three
  // structural facts above: tall enough pagoda, enough bridges, your own worker
  // present. Anyone standing on a legal island may call it, however outnumbered.
  // Deliberately not replaced with a weaker test: the caller still pays for it
  // by handing every other player their own pieces' VP (see the scoring loop
  // below), which is the self-correcting brake the majority rule was doing
  // badly.

  // === SCORING ===
  const vpScored = {};
  for (let i = 0; i < gameState.players.length; i++) {
    vpScored[i] = 0;
  }

  // The same numbers, kept per player and per component, so the UI can show
  // WHERE a festival's points came from without recomputing the rules (and
  // drifting from them). Pure bookkeeping - nothing below reads it.
  const breakdown = [];

  // All players score for their bridges and pagoda floors on the island
  // (even players with no worker there - a pagoda floor alone still scores)
  const islandBridges = getBridgesOnIsland(gameState, islandId);
  for (const scoringPlayer of gameState.players) {
    const pidx = scoringPlayer.id;
    const bridges = islandBridges.filter(b => b.ownerId === pidx);
    const pagodaFloors = islandState.pagoda.floors.filter(f => f.playerId === pidx);
    const workers = islandState.workers[pidx] || 0;

    const totalPieces = bridges.length + pagodaFloors.length + workers;
    vpScored[pidx] += totalPieces * islandState.tile.vp;

    breakdown.push({
      id: pidx,
      name: scoringPlayer.name,
      color: scoringPlayer.color,
      workers,
      floors: pagodaFloors.length,
      bridges: bridges.length,
      pieces: totalPieces,
      islandVP: totalPieces * islandState.tile.vp,
      fireflyVP: 0,
      totalVP: 0,
      scoreBefore: scoringPlayer.score,
      scoreAfter: scoringPlayer.score,
      fishReturned: false,
    });
  }

  // Festival caller gets Firefly Bonus: FESTIVAL.fireflyBonusPerWorker VP per
  // worker on islands directly connected by exactly 1 bridge (BAL-31: 1 VP)
  const fireflyVP = calculateFireflyBonus(gameState, islandId, player.id);
  vpScored[player.id] += fireflyVP;

  // Firefly detail: the same island set the bonus itself walks (B3), split into
  // "on the island" and "one bridge away" so the modal can show the sum.
  const fireflyNeighbours = getIslandsOneBridgeAway(gameState, islandId);
  const countWorkers = (id) => {
    const st = gameState.islands[id];
    if (!st) return 0;
    return Object.values(st.workers).reduce((sum, n) => sum + (n || 0), 0);
  };
  const fireflyOnIsland = countWorkers(islandId);
  const fireflyOnNeighbours = fireflyNeighbours.reduce((sum, id) => sum + countWorkers(id), 0);

  // SŌRIN BONUS (Dean, 7 August 2026): the caller also takes the next rung of the
  // table's shared ladder — 10 for the first festival of the game, 8 for the
  // second, down to 0 from the ninth. See FESTIVAL.sorinBonusLadder.
  //
  // Read BEFORE the counter is bumped (resolution step 1 below), because the
  // ladder is indexed by festivals ALREADY held: this festival is the
  // (festivalsHeld + 1)th, and it takes rung `festivalsHeld`.
  //
  // Kept out of `vpScored` and applied on its own below so it can carry its own
  // VP_SOURCE. Folding it into 'festivalCaller' would have made the one number
  // this rule exists to move — how much the caller's timing is worth — invisible
  // in exactly the stats table used to balance it.
  const festivalNumber = gameState.festivalsHeld + 1;
  const sorinBonus = festivalSorinBonus(gameState.festivalsHeld);

  // Apply scores
  for (const pidx in vpScored) {
    const id = parseInt(pidx);
    gameState.players[id].score += vpScored[pidx];
    // Caller and bystanders are separate sources: "how much does calling a
    // festival pay you" and "how much does it pay everyone else" are different
    // design questions, and the caller's share is the one the festival timing
    // argument turns on.
    emit(gameState, EV.VP, {
      playerId: id,
      amount: vpScored[pidx],
      source: id === player.id ? 'festivalCaller' : 'festivalPassive',
    });
  }

  // The Sōrin Bonus, as its own award. Skipped entirely at 0 so the ladder's tail
  // does not fill the score log with +0 lines.
  if (sorinBonus > 0) {
    player.score += sorinBonus;
    vpScored[player.id] += sorinBonus;   // so the breakdown row's total is the whole take
    emit(gameState, EV.VP, {
      playerId: player.id,
      amount: sorinBonus,
      source: 'festivalSorinBonus',
    });
  }

  for (const row of breakdown) {
    row.fireflyVP = row.id === player.id ? fireflyVP : 0;
    row.sorinBonus = row.id === player.id ? sorinBonus : 0;
    row.totalVP = vpScored[row.id];
    row.scoreAfter = gameState.players[row.id].score;
  }

  // === FESTIVAL RESOLUTION ===

  // 1. Close the island and place the Sorin cap
  //
  // SETTLED RULE (Dean, Q12/D11/D13, 25 July 2026): "yes, only 1 festival. After
  // the festival, you also cannot add any more pagodas to the island."
  //
  // `sorinCapped` is the record of "a festival has been held here". It means the
  // island is closed to both further festivals and further pagoda floors, and it
  // is set REGARDLESS of pagoda height (a festival on a bare island still spends
  // it) and REGARDLESS of whether a physical Sorin was left in the supply. The
  // ruling is about the festival happening, not about a token being available:
  // once the supply empties, festivals must still close their island, or the last
  // round of the game turns into a free-for-all where a single island can be
  // re-farmed. The name is kept because the UI and the bots read this field and
  // a rename would break them; read it as "festival held here".
  //
  // BAL-27: the supply is a CLOCK, not a stock, so an empty supply never refuses
  // a festival — the seal comes from an unlimited reserve instead. The two are
  // tracked separately so `sorinSupply` stays the end-game clock (it stops at
  // zero, and checkEndGame() reads that once) while `sorinFromReserve` records
  // the borrowing. Rolling them into one signed number would either re-trigger
  // the end or make the clock read as "-2 festivals left".
  islandState.pagoda.sorinCapped = true;
  if (gameState.sorinSupply > 0) {
    gameState.sorinSupply--;
  } else {
    gameState.sorinFromReserve = (gameState.sorinFromReserve || 0) + 1;
  }

  // Step the Sōrin Bonus ladder on. UNCONDITIONAL, unlike the supply decrement
  // above: the bonus is paid for holding a festival, so holding one always uses
  // up a rung whether or not a physical seal was there to take. The value this
  // festival paid was read further up, before this line.
  gameState.festivalsHeld++;

  // 2. Every player with a worker on the island takes their fish back out of the
  //    Palace. R1: the price track is per player, so getting the fish back also
  //    resets that player's price to the first step (3 coins) — `fishPlaced` is
  //    both "how many of my fish are in the Palace" and the index into
  //    LUCKY_FISH_COSTS, so one field does both jobs.
  //
  //    The refill goes to THAT PLAYER'S OWN maximum, not to the starting 3.
  //    Nothing lowers `fishMax` since BAL-17 deleted the fish sacrifice, so the
  //    two are the same number today — but this is the line private goal #26
  //    ("gain back ALL of your fish") is written against, and reading the field
  //    keeps the refill correct if the fish count ever moves again.
  //
  //    BAL-29: fish come back from the PROSPERITY AREA too, so `fishProsperity`
  //    is cleared alongside `fishPlaced`. Nothing is destroyed by either use.
  //    This line is load-bearing for the end-game guarantee: a festival is the
  //    ONLY thing that refills Prosperity, which is what stops a table taking it
  //    forever without ever advancing the Sōrin clock (see PROSPERITY).
  const callerFishBefore = player.fish;
  for (const pidx in islandState.workers) {
    const count = islandState.workers[pidx] || 0;
    if (count > 0) {
      const attendee = gameState.players[parseInt(pidx)];
      attendee.fish = attendee.fishMax ?? STARTING_RESOURCES.fish;
      attendee.fishPlaced = 0;
      attendee.fishProsperity = 0;
      const row = breakdown.find(r => r.id === attendee.id);
      if (row) row.fishReturned = true;
    }
  }

  // 3. Record the event flags several private goal cards are judged on.
  // These describe the MOMENT of the festival, which the board state no longer
  // shows once the turn is over - see the comment block above createGame().
  // Only the caller earns them, and once set they are never cleared.
  const flags = player.eventFlags;

  flags.festivalsCalled++;

  // Worker counts on the festival island, split caller vs everyone else
  const callerWorkers = islandState.workers[player.id] || 0;
  const otherWorkerCounts = [];
  let opponentWorkerTotal = 0;
  for (const pidx in islandState.workers) {
    if (parseInt(pidx) === player.id) continue;
    const count = islandState.workers[pidx] || 0;
    if (count > 0) {
      otherWorkerCounts.push(count);
      opponentWorkerTotal += count;
    }
  }

  if (otherWorkerCounts.length === 0) {
    flags.festivalAlone = true;
  } else if (otherWorkerCounts.every(count => callerWorkers <= count)) {
    // "Fewest workers of any player present." Ties COUNT - you need only that
    // nobody present has FEWER than you.
    // Requires someone else to actually be present: with nobody to compare
    // against the test is vacuous, and being alone is already its own card.
    flags.festivalWithFewestWorkers = true;
  }

  if (opponentWorkerTotal >= 3) {
    flags.festivalWith3PlusOpponents = true;
  }

  // "Invited" islands: distinct islands exactly one bridge away that have at
  // least one worker on them, whoever owns it - the same set and the same
  // any-owner reading as the Firefly Bonus above.
  let invitedIslands = 0;
  for (const neighbourId of getIslandsOneBridgeAway(gameState, islandId)) {
    const neighbour = gameState.islands[neighbourId];
    if (!neighbour) continue;
    const occupied = Object.values(neighbour.workers).some(count => (count || 0) > 0);
    if (occupied) invitedIslands++;
  }
  if (invitedIslands >= 2) {
    flags.festivalInvited2Islands = true;
  }

  // Step 2 above refilled the caller to their own maximum; this only counts if
  // they were actually short and therefore gained at least one back.
  if (player.fish > callerFishBefore) {
    flags.fishRestored = true;
  }

  gameState.turnState.mainActionDone = true;

  // Check end-game condition
  checkEndGame(gameState);

  // Everything the UI needs to explain the score, straight from the numbers the
  // scoring above actually used. Returning it is additive: callers that ignore
  // the value (the bots, the tests) are unaffected.
  return {
    islandId,
    size: islandState.tile.size,
    vpPerPiece: islandState.tile.vp,
    pagodaHeight,
    bridgeCount,
    callerId: player.id,
    callerName: player.name,
    players: breakdown,
    firefly: {
      perWorker: FESTIVAL.fireflyBonusPerWorker,
      onIsland: fireflyOnIsland,
      onNeighbours: fireflyOnNeighbours,
      neighbourIslands: fireflyNeighbours,
      vp: fireflyVP,
    },
    // The Sōrin Bonus this festival paid, and where on the ladder it came from.
    // `next` is what the FOLLOWING festival will pay — the modal shows it so a
    // player leaves the biggest scoring event in the game knowing what waiting
    // costs.
    sorinBonus: {
      vp: sorinBonus,
      festivalNumber,
      next: festivalSorinBonus(gameState.festivalsHeld),
      ladder: FESTIVAL.sorinBonusLadder.slice(),
    },
    sorinRemaining: gameState.sorinSupply,
    // BAL-27: true when this festival's seal came from the reserve rather than
    // the supply, i.e. it was held during the final round. The modal says so —
    // otherwise "0 festivals left" while a festival is being resolved reads as a
    // bug rather than as the rule.
    sorinFromReserve: gameState.sorinFromReserve || 0,
  };
}

/**
 * Move up to 3 workers
 * movements = [{ workerId, path: [islandId, islandId, ...] }, ...]
 *
 * WHAT ONE MOVEMENT IS (R3, §7.2)
 * -------------------------------
 * A movement is EITHER
 *   (a) a run along the MOVER'S OWN bridges, of any length, costing nothing; or
 *   (b) a single hop, exactly two islands, across ONE bridge owned by someone
 *       else, costing 1 coin paid to that bridge's owner.
 * Nothing else. A route that mixes the two decomposes STRICTLY into separate
 * movements - own-run, rival hop, own-run is three movements, not one - and
 * submitting it as a single movement is rejected rather than silently split,
 * because the split changes how many of the three movements the turn has left.
 *
 * The batch is atomic: EVERY movement is validated first, against a scratch copy
 * of the worker counts so that movements later in the batch see the effect of
 * earlier ones. Only if the whole batch is legal is anything applied. A batch
 * that throws leaves the game state untouched - previously the first movements
 * were already committed and the turn was left half-applied.
 */
export function move3(gameState, movements = []) {
  const player = gameState.players[gameState.currentPlayerIndex];

  if (movements.length > 3) {
    throw new Error('Can only move up to 3 workers');
  }

  // --- Phase 1: validate everything, mutating only the scratch copy ---
  const scratchWorkers = {};
  for (const id in gameState.islands) {
    scratchWorkers[id] = { ...gameState.islands[id].workers };
  }

  const planned = [];
  let totalTollCost = 0;

  for (const movement of movements) {
    const path = movement.path;
    if (!path || path.length < 2) {
      throw new Error('Invalid movement path');
    }

    const fromIsland = path[0];
    const toIsland = path[path.length - 1];

    // Validate: player has worker on starting island
    const fromCount = scratchWorkers[fromIsland] ? scratchWorkers[fromIsland][player.id] || 0 : 0;
    if (fromCount === 0) {
      throw new Error(`No worker on starting island ${fromIsland}`);
    }

    // Validate: path is connected via player's network or opponent's (with toll cost)
    const isValidPath = validateWorkerPath(gameState, player.id, path, scratchWorkers);
    if (!isValidPath.valid) {
      throw new Error(`Invalid path: ${isValidPath.reason}`);
    }

    totalTollCost += isValidPath.tollCost;
    planned.push({
      from: fromIsland,
      to: toIsland,
      tollCost: isValidPath.tollCost,
      tollsOwed: [...isValidPath.tollsOwed],
    });

    // Apply to the scratch copy so the next movement in the batch sees it
    scratchWorkers[fromIsland][player.id]--;
    scratchWorkers[toIsland][player.id] = (scratchWorkers[toIsland][player.id] || 0) + 1;
  }

  // Tolls are paid for the batch as a whole, so check affordability for the
  // batch as a whole rather than letting a later movement drive coins negative.
  if (totalTollCost > player.coins) {
    throw new Error(`Not enough coins for tolls (need ${totalTollCost}, have ${player.coins})`);
  }

  // --- Phase 2: apply. Everything below here is known to be legal. ---
  for (const move of planned) {
    gameState.islands[move.from].workers[player.id]--;
    gameState.islands[move.to].workers[player.id] = (gameState.islands[move.to].workers[player.id] || 0) + 1;

    // A toll is a TRANSFER: the total in play is unchanged, only who holds it.
    adjustCoins(gameState, player, -move.tollCost, 'tollPaid');
    for (const ownerIdx of move.tollsOwed) {
      adjustCoins(gameState, gameState.players[ownerIdx], 1, 'tollReceived');
    }
  }

  gameState.turnState.mainActionDone = true;
}

/**
 * THE ONE SIDE ACTION OF THE TURN
 *
 * §7: a turn is one main action plus AT MOST ONE side action - complete a goal
 * (public or private, §7.1), or use a Lucky Fish for an extra main action (§7.4).
 * The fish IS the side action, not a free extra on top of one.
 *
 * BAL-29 added a THIRD: Prosperity (§5.5), placing a Lucky Fish on the board's
 * Prosperity area for coins. Read the rulebook's way it is not a third at all —
 * it is the Lucky Fish's second destination — but either way it comes through
 * here and spends the same one slot. See prosperity().
 *
 * getValidActions() gates on this, but every one of these entry points used
 * to SET turnState.sideActionDone without ever CHECKING it, so a bot or a
 * scripted play that called the engine directly could claim two goals or spend
 * three fish in one turn. The engine now enforces its own rule.
 */
function requireSideAction(gameState, what) {
  if (gameState.turnState && gameState.turnState.sideActionDone) {
    throw new Error(`Side action already used this turn (cannot also ${what})`);
  }
}

/**
 * Complete a public goal
 * R4: the reward is the VP printed on the card and nothing else. Public goal
 * reward tiles are not a rule and the engine ignores a `rewardTile` key even if
 * one somehow reappears on a stack.
 */
export function completePublicGoal(gameState, stackIndex) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const stack = gameState.publicGoalStacks[stackIndex];

  requireSideAction(gameState, 'complete a public goal');

  if (isRaceMode(gameState)) {
    throw new Error('This game uses race goals - claim them with claimRaceGoal()');
  }

  if (!stack || stack.cards.length === 0) {
    throw new Error('No cards in this goal stack');
  }

  const card = stack.cards[0];

  // The card's condition must actually be met right now
  if (!isGoalAchieved(gameState, player.id, card.condition)) {
    throw new Error(`Goal not met: ${card.text || stack.name} (${card.label ?? card.condition?.value ?? ''})`);
  }

  player.score += card.vp;
  emit(gameState, EV.VP, { playerId: player.id, amount: card.vp, source: 'publicGoal' });

  // Move card to completed
  stack.completed.push(card);
  stack.cards.shift();

  // Event flag: cumulative count of public goal cards claimed — see createGame()
  player.eventFlags.publicGoalsClaimed++;

  gameState.turnState.sideActionDone = true;

  checkEndGame(gameState);
}

/**
 * Is this game using race goals rather than the classic ladder stacks?
 * A state with no `goalMode` (an older save) is classic.
 */
export function isRaceMode(gameState) {
  return Boolean(gameState) && gameState.goalMode === GOAL_MODES.RACE;
}

/**
 * Why `playerId` cannot claim race goal `goalIndex` right now, or null if they
 * can (given a worker to pay with). Pure read. Checks, in this order:
 * race mode, a real card, not already claimed by this player, a free payout
 * space, the condition, and a worker to pay (supply or on any island).
 *
 * It does NOT check whose turn it is or the side-action slot - getValidActions()
 * and claimRaceGoal() do that. Exported for the UI (to explain a greyed-out
 * card) and the bot.
 */
export function getRaceGoalClaimBlock(gameState, playerId, goalIndex) {
  if (!isRaceMode(gameState)) return 'This game uses the classic public goals';
  const card = (gameState.raceGoals || [])[goalIndex];
  if (!card) return 'Invalid race goal index';
  if (card.claims.some(claim => String(claim.playerId) === String(playerId))) {
    return `You have already claimed ${card.name}`;
  }
  const payouts = getRaceGoalPayouts(gameState.players.length);
  if (card.claims.length >= payouts.length) return `${card.name} has no free space left`;
  if (!isGoalAchieved(gameState, playerId, card.condition)) return `Goal not met: ${card.name}`;
  const player = gameState.players.find(p => String(p.id) === String(playerId));
  if (!player) return 'Unknown player';
  if ((player.workersInPersonalSupply || 0) <= 0
      && !Object.values(gameState.islands).some(island => (island.workers[player.id] || 0) > 0)) {
    return 'No worker to place on the goal';
  }
  return null;
}

/**
 * Claim a RACE GOAL (race mode only) as the turn's side action.
 *
 *   goalIndex    - index into gameState.raceGoals
 *   fromIslandId - where the paid worker comes from. Ignored while the player
 *                  has workers in their personal supply (the worker always comes
 *                  from the supply then). REQUIRED once the supply is empty: an
 *                  island id where the player has at least one worker (any
 *                  island, starters included).
 *
 * The claim takes the next free payout space (getRaceGoalPayouts: 12 / 8 / 4,
 * no third space at two players), adds that VP to the score immediately, pays
 * one worker onto the card (player.workersOnGoals), records
 * { playerId, vp, space } on card.claims and spends the side action. A worker on
 * a goal card is on no island, so it counts for no metric, festival or majority.
 *
 * The condition is checked BEFORE the worker is removed: a player who meets it
 * now may pay with a worker whose removal would break it.
 *
 * Throws (and changes nothing) if: the side action is spent; not race mode; bad
 * index; this player already claimed this card; no free space; condition not
 * met; supply empty and `fromIslandId` missing or holding none of their workers.
 *
 * Returns the claim record.
 */
export function claimRaceGoal(gameState, goalIndex, fromIslandId = null) {
  const player = gameState.players[gameState.currentPlayerIndex];

  requireSideAction(gameState, 'claim a public goal');

  if (!isRaceMode(gameState)) {
    throw new Error('This game uses classic public goals - claimRaceGoal() is race mode only');
  }

  const card = (gameState.raceGoals || [])[goalIndex];
  if (!card) {
    throw new Error('Invalid race goal index');
  }
  if (card.claims.some(claim => String(claim.playerId) === String(player.id))) {
    throw new Error(`You have already claimed ${card.name}`);
  }

  const payouts = getRaceGoalPayouts(gameState.players.length);
  const space = card.claims.length;
  if (space >= payouts.length) {
    throw new Error(`${card.name} has no free space left`);
  }

  // Condition first, BEFORE any worker moves
  if (!isGoalAchieved(gameState, player.id, card.condition)) {
    throw new Error(`Goal not met: ${card.name} (${card.text})`);
  }

  // Validate the worker source before mutating anything
  let sourceIsland = null;
  if ((player.workersInPersonalSupply || 0) <= 0) {
    if (fromIslandId === null || fromIslandId === undefined) {
      throw new Error('Your supply is empty - choose an island to take the worker from');
    }
    sourceIsland = gameState.islands[fromIslandId];
    if (!sourceIsland) {
      throw new Error(`Unknown island ${fromIslandId}`);
    }
    if ((sourceIsland.workers[player.id] || 0) < 1) {
      throw new Error(`You have no worker on ${fromIslandId} to place on the goal`);
    }
  }

  // --- apply ---
  if (sourceIsland) {
    sourceIsland.workers[player.id] -= 1;
  } else {
    player.workersInPersonalSupply -= 1;
  }
  player.workersOnGoals = (player.workersOnGoals || 0) + 1;

  const vp = payouts[space];
  const claim = { playerId: player.id, vp, space };
  card.claims.push(claim);

  player.score += vp;
  emit(gameState, EV.VP, { playerId: player.id, amount: vp, source: 'raceGoal' });

  // Same cumulative counter classic claims bump - see createGame()
  player.eventFlags.publicGoalsClaimed++;

  gameState.turnState.sideActionDone = true;

  checkEndGame(gameState);
  return { ...claim };
}

/**
 * Complete a private goal
 *
 * R11 (Dean, 26 July 2026): completing a private goal pays the card's VP and
 * NOTHING else. The "choose 1 bonus: +1 worker or 2 coins" that the board's
 * Private Goals panel showed (§9.3) has been removed from the design, so there
 * is no reward choice to make and no recruit to place — which is why this takes
 * no `rewardChoice` argument any more. Callers that still pass one are harmless;
 * it is ignored.
 *
 * The VP is added only AFTER every validation has passed. It used to be applied
 * before the reward choice was checked, so an invalid choice threw with the
 * score already raised.
 */
export function completePrivateGoal(gameState, goalIndex) {
  const player = gameState.players[gameState.currentPlayerIndex];

  requireSideAction(gameState, 'complete a private goal');

  if (goalIndex < 0 || goalIndex >= player.privateGoals.length) {
    throw new Error('Invalid private goal index');
  }

  const goal = player.privateGoals[goalIndex];

  if (!isGoalAchieved(gameState, player.id, goal.condition)) {
    throw new Error(`Private goal not met: ${goal.title || goal.condition}`);
  }

  player.score += goal.vp;
  emit(gameState, EV.VP, { playerId: player.id, amount: goal.vp, source: 'privateGoal' });
  player.privateGoalsCompleted.push(goal);
  player.privateGoals.splice(goalIndex, 1);

  gameState.turnState.sideActionDone = true;
}

/**
 * PROSPERITY (§5.5) — a SIDE action, taken by placing a Lucky Fish (BAL-29).
 *
 * Place `PROSPERITY.fishCost` of your fish on the board's Prosperity area and
 * take `prosperityPayout()` coins. This is the game's rescue valve: the move a
 * player makes when they have no money and no legal build, and it is
 * deliberately available even when they have plenty of both, so that taking it
 * is a decision rather than a status.
 *
 * IT SPENDS THE SIDE ACTION, the same slot as claiming a goal and the same slot
 * as the Palace. Two consequences that the rest of the engine leans on:
 *
 *   - THE MAIN ACTION IS UNTOUCHED. A player who takes the money still builds,
 *     moves or holds a festival this turn. Closing `mainActionDone` here would
 *     be BAL-19 back.
 *   - IT IS ONCE A TURN by construction, with no counter needed anywhere.
 *
 * Charging the side action is what makes it a decision — declining it buys you a
 * goal card. The no-slot version was measured and rejected; the peak-coin table
 * in PROSPERITY (rules.js) is why, and `PROSPERITY.freeAction` still runs it for
 * comparison.
 *
 * The END-GAME GUARANTEE is carried by the fish, not by this slot: at most
 * `fishMax / fishCost` Prosperities can happen before a festival is needed to
 * refill them, and a festival spends a Sōrin off the end-game clock.
 *
 * Palace prices are untouched — `fishPlaced` is Palace-only and this advances
 * `fishProsperity` instead, so taking Prosperity never makes the next Lucky Fish
 * dearer and never satisfies private goal #28 Fishy.
 *
 * Replaces the BAL-19 main-action form. Which in turn replaced
 * discardPrivateGoal(), deleted along with its `turnState.goalDiscardDone` gate.
 */
export function prosperity(gameState) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const fishCost = PROSPERITY.fishCost;

  // The slot. Deliberately NOT a check on mainActionDone — that would be the
  // BAL-19 rule back, and it is the single most likely way this reverts by
  // accident.
  //
  // `PROSPERITY.freeAction` is the rejected no-slot arm, off in every committed
  // build; it is a harness switch, not a rule.
  if (!PROSPERITY.freeAction) {
    requireSideAction(gameState, 'take Prosperity');
  }

  if ((player.fish || 0) < fishCost) {
    throw new Error(
      fishCost === 1
        ? 'No Lucky Fish available (Prosperity costs a fish)'
        : `Prosperity costs ${fishCost} Lucky Fish (you have ${player.fish || 0})`
    );
  }

  player.fish -= fishCost;
  player.fishProsperity = (player.fishProsperity || 0) + fishCost;

  adjustCoins(gameState, player, prosperityPayout(gameState, player.id), 'prosperity');

  if (!PROSPERITY.freeAction) gameState.turnState.sideActionDone = true;
}

/**
 * Islands where this player owns the TOP floor of the pagoda.
 *
 * The top floor is the last one placed, so this is `floors[floors.length - 1]`
 * and nothing more - a sorin cap does not change it, it freezes it, which is the
 * property that makes the marker worth having.
 *
 * Exported because the bot scorer and the action menu both need the same number
 * as the engine. A second implementation anywhere would drift.
 */
export function countTopFloors(gameState, playerId) {
  let n = 0;
  for (const islandId in gameState.islands) {
    const floors = gameState.islands[islandId].pagoda.floors;
    if (!floors.length) continue;
    if (String(floors[floors.length - 1].playerId) === String(playerId)) n++;
  }
  return n;
}

/** Islands where this player owns AT LEAST ONE pagoda floor (the other ramp). */
export function countOwnedPagodas(gameState, playerId) {
  let n = 0;
  for (const islandId in gameState.islands) {
    const floors = gameState.islands[islandId].pagoda.floors;
    if (floors.some(f => String(f.playerId) === String(playerId))) n++;
  }
  return n;
}

/**
 * What Prosperity pays THIS player right now (5.5).
 *
 * With `PROSPERITY.perTopFloor` at 0 - the adopted rule - this is the flat
 * payout and the board is not consulted at all.
 */
export function prosperityPayout(gameState, playerId) {
  const perTop = PROSPERITY.perTopFloor || 0;
  const perOwned = PROSPERITY.perOwnedPagoda || 0;
  return PROSPERITY.coins
    + (perTop ? perTop * countTopFloors(gameState, playerId) : 0)
    + (perOwned ? perOwned * countOwnedPagodas(gameState, playerId) : 0);
}

/**
 * Spend a Lucky Fish to take an extra main action
 *
 * R1: the price track is PER PLAYER — your 1st fish costs 3, your 2nd 5, your
 * 3rd 7, indexed by your own `fishPlaced`. What another player has spent is
 * irrelevant. A festival returns your fish and resets the price with them.
 * B8: all FOUR main actions are available, Move 3 included (§7.4).
 *
 * BAL-29: `fishPlaced` counts PALACE fish only. A player who has put fish on the
 * Prosperity area has fewer fish in hand but the same Palace price — the two
 * destinations are priced independently by design — so the two checks below
 * genuinely test different things and both are needed: `fishPlaced` guards the
 * end of the cost ladder, `player.fish` guards actually having a fish to place.
 */
export function spendLuckyFish(gameState, extraMainAction) {
  const player = gameState.players[gameState.currentPlayerIndex];

  requireSideAction(gameState, 'spend a Lucky Fish');

  // Validate the extra action type FIRST. This used to be checked at the very
  // end, after the coins and the fish had already been spent, so a bad action
  // type left the player charged for nothing.
  if (![MAIN_ACTIONS.BUILD_BRIDGE, MAIN_ACTIONS.BUILD_PAGODA, MAIN_ACTIONS.HOLD_FESTIVAL, MAIN_ACTIONS.MOVE_3].includes(extraMainAction)) {
    throw new Error('Invalid extra action (a Lucky Fish buys one of the four main actions)');
  }

  const fishPlaced = player.fishPlaced || 0;
  if (fishPlaced >= LUCKY_FISH_COSTS.length) {
    throw new Error('All of your Lucky Fish are already in the Palace');
  }

  const cost = LUCKY_FISH_COSTS[fishPlaced];

  if (player.coins < cost) {
    throw new Error(`Not enough coins (need ${cost}, have ${player.coins})`);
  }

  if (player.fish < 1) {
    throw new Error('No Lucky Fish available');
  }

  // Deduct coins and fish, and advance this player's own price track
  adjustCoins(gameState, player, -cost, 'luckyFish');
  player.fish--;
  player.fishPlaced = fishPlaced + 1;

  // The extra main action itself is performed by the caller. Record it as a
  // pending-action flag so the entitlement lives in the state rather than only
  // in the UI's memory - see the comment block above createGame().
  gameState.turnState.pendingLuckyFishAction = extraMainAction;

  gameState.turnState.sideActionDone = true;
}

/**
 * End the current player's turn
 */
export function endTurn(gameState) {
  // R5 (§8), as rewritten by BAL-27: a trigger no longer ends the game on the
  // turn it fires. The ROUND IS PLAYED OUT, so every player finishes the game
  // having taken the same number of turns. checkEndGame() worked out how many
  // table turns that is; this counts them down, and the game closes when the
  // last seat in the round has finished.
  //
  // This restores the original D12 behaviour that the 25 July 2026 R5 reversed.
  // The reason it is safe to restore is that the Sorin supply is no longer a
  // stock — see the `sorinSupply` comment in createGame(). The old objection to
  // playing the round out was that a triggering festival left the players after
  // it in a broken game with no seals to take; now they simply take one from the
  // reserve.
  if (gameState.endGameTriggered && !gameState.gameOver) {
    gameState.finalTurnsRemaining = (gameState.finalTurnsRemaining ?? 1) - 1;
    if (gameState.finalTurnsRemaining <= 0) {
      gameState.finalTurnsRemaining = 0;
      gameState.gameOver = true;
      calculateFinalScores(gameState);
    }
  }

  // Move to next player
  gameState.currentPlayerIndex = (gameState.currentPlayerIndex + 1) % gameState.players.length;

  // Reset turn state for new player. This is also what clears every
  // pending-action flag: an entitlement the UI did not honour expires with the
  // turn rather than leaking into the next player's.
  gameState.turnState = {
    mainActionDone: false,
    sideActionDone: false,
    selectedAction: null,
    pendingBridgeSelection: null,
    pendingStartIslandRecruit: 0,
    pendingBridgeRecruit: null,
    pendingLuckyFishAction: null,
  };

  gameState.turnCount++;

  // BAL-13: there is NO per-turn income any more. BAL-11's §7.3 side action paid
  // 1 coin per token per turn, and it went with that action — per-turn income
  // and "a genuinely optional rescue" could not coexist on the same card, and
  // the income was exactly what made taking one correct on every turn of the
  // game. See balance-changes.md, BAL-10 to BAL-13.
}

/**
 * Check end-game conditions
 *
 * A trigger does NOT end the game mid-turn: it flags the end, works out how much
 * of the round is left to play, and endTurn() closes the game when that runs out
 * (R5 / BAL-27). All three triggers go through this same path, and only the
 * FIRST one to fire counts — the early return below means a second trigger going
 * off during the final round cannot re-open or extend the clock.
 */
export function checkEndGame(gameState) {
  // Already over, or the end has already been flagged - nothing to do.
  if (gameState.gameOver || gameState.endGameTriggered) {
    return;
  }

  let reason = null;

  // Condition 1: Sorin supply exhausted
  if (gameState.sorinSupply === 0) {
    reason = 'sorin';
  }

  // Condition 2: A player placed their last pagoda floor
  if (!reason && gameState.players.some(player => player.pagodaFloorsRemaining === 0)) {
    reason = 'pagoda';
  }

  // Condition 3: All public goal cards completed. CLASSIC ONLY - race mode has
  // no such trigger, and its empty publicGoalStacks would make `every` true on
  // turn one.
  if (!reason && !isRaceMode(gameState)
      && gameState.publicGoalStacks.every(stack => stack.cards.length === 0)) {
    reason = 'goals';
  }

  if (!reason) {
    return;
  }

  gameState.endGameTriggered = true;
  gameState.gameOverReason = reason;

  // BAL-27: how much round is left. Play always runs seat 0 → seat N-1 and
  // repeats, so the turns still owed are the current player's own (they finish
  // the turn they are in) plus one each for every seat after them. That is
  // exactly `players.length - currentPlayerIndex`, and it lands everyone on the
  // same number of turns.
  //
  // A trigger that fires on the LAST seat of the round therefore owes one turn —
  // the current one — and the game ends as soon as it is over, which is both
  // correct and identical to the pre-BAL-27 behaviour in that one case.
  gameState.finalTurnsRemaining =
    gameState.players.length - gameState.currentPlayerIndex;
}

/**
 * Calculate final scores including the island-group bonus and penalties
 * Idempotent: only ever adjusts scores once per game.
 */
export function calculateFinalScores(gameState) {
  if (gameState.finalScoresApplied) {
    return;
  }
  gameState.finalScoresApplied = true;

  // Island-group bonus (per-player table bonus + 15 VP for the biggest group of
  // all — BAL-15 made that a connected group rather than a route). This also
  // seeds player.endGame with the breakdown the end screen has to show (B9).
  //
  // BAL-13: that is now the WHOLE of final scoring. The §7.3 side action's
  // end-game penalty was the only other step and that action is deleted. BAL-17's
  // discard is paid in cards, during the game, not in VP at the end — a discarded
  // goal simply never scores.
  applyEndGameBonuses(gameState);
}

/**
 * Final standings, best first (B9, §8)
 *
 * Most VP wins; a tie is broken by COINS. Still tied is a genuine shared
 * victory, and the order between those players is not meaningful. Returns a new
 * array of the same player objects - it never mutates the game state, so it is
 * safe to call from a renderer.
 */
/**
 * Move coins, and tell the collector.
 *
 * EVERY coin change in the engine goes through here. Not for the arithmetic —
 * `player.coins += n` was never wrong — but because two things can only be known
 * at the moment of the change:
 *
 *   WHERE THE MONEY CAME FROM. `reason` builds a coin-flow ledger for free, which
 *   is what answers "is Prosperity paying for itself" without a bespoke probe.
 *
 *   THE PEAK. stats-bot.md 5.7/5.8 ask for the highest total in play and the
 *   highest one player ever held, because the box is printed with 50 coins and
 *   the engine models no supply at all — it will happily run a game the physical
 *   prototype cannot. A peak sampled at end of turn WOULD BE WRONG: Prosperity
 *   pays 3 coins and the same turn can spend them on bridge cells, so the high
 *   water mark never appears in an end-of-turn snapshot.
 *
 * The whole table is sampled on every change, not just the player who moved,
 * because "most coins in play at once" is a property of the table. A toll is the
 * case that proves it: one player pays, another receives, per-player peaks can
 * move and the total in play does not change at all.
 */
export function adjustCoins(gameState, player, delta, reason) {
  if (!delta) return;
  player.coins += delta;
  emit(gameState, EV.COINS, { playerId: player.id, delta, reason, total: player.coins });
  const stats = getStats(gameState);
  if (stats) stats.sampleCoins(gameState.players.map(p => [p.id, p.coins]));
}

export function getFinalRankings(gameState) {
  return [...gameState.players].sort(
    (a, b) => (b.score - a.score) || ((b.coins || 0) - (a.coins || 0))
  );
}

/**
 * Who won (B9, §8 step 5)
 *
 * Returns an ARRAY, always. One entry is an outright win; two or more is a
 * genuine shared victory - level on VP *and* on the coin tie-break, which §8
 * leaves as a draw rather than inventing a third tier.
 *
 * WHY THIS EXISTS, and why every harness must call it rather than sorting for
 * itself. Until 07/08/2026 nothing outside `tests/rules-audit.mjs` called
 * `getFinalRankings()`, and every simulation harness picked a winner with
 * `scores.indexOf(Math.max(...scores))`. `indexOf` returns the FIRST match, so
 * every tied game was silently awarded to the lowest-numbered seat - which is
 * the seat whose win rate the project has spent seven builds trying to explain.
 * The arena scripts had the opposite bug: they called every VP tie a draw and
 * never applied the coin tie-break at all.
 *
 * The lesson generalises past this game: a harness must ask the engine who won,
 * because only the engine knows the tie-break rules. See
 * SIMULATION_DRIVEN_BALANCE_METHOD §8.
 */
export function getWinners(gameState) {
  const ranked = getFinalRankings(gameState);
  if (ranked.length === 0) return [];
  const top = ranked[0];
  return ranked.filter(
    p => p.score === top.score && (p.coins || 0) === (top.coins || 0)
  );
}

/**
 * HELPER FUNCTIONS
 */

/**
 * Is this goal's condition satisfied by the player right now?
 *
 * TODO(Q7): private goal cards have no content yet, so their `condition` is a
 * placeholder STRING rather than the { metric, op, value } object the public
 * cards carry. A string cannot be evaluated, so it is treated as unverifiable
 * and allowed. Once real private goals exist, give them object conditions and
 * this tolerance disappears on its own.
 */
function isGoalAchieved(gameState, playerId, condition) {
  if (typeof condition === 'string' || condition == null) {
    return true;
  }
  return checkGoalCondition(gameState, playerId, condition);
}

/**
 * BRIDGE GEOMETRY
 *
 * Every island occupies a 3x3 block of grid cells whose top-left corner is the
 * island's { x, y }. A bridge runs in a straight line - horizontally or
 * vertically - through the water between two islands, one cell wide, and
 * occupies every water cell it passes over. Its cost is 1 bridge token + 1 coin
 * per cell, so the cells are not cosmetic: they ARE the price of the bridge.
 *
 * Two islands connected horizontally overlap in one to three grid ROWS, so
 * there are up to three parallel "lanes" a bridge could take between them; the
 * same applies to COLUMNS for a vertical connection. A lane that would pass
 * over a third island is not a legal route and is discarded.
 *
 * This mirrors calculateBridgeCells() in src/ui/main.js, which traces the same
 * path from the edge cell the human clicked. Keeping the rule here means bots
 * and scripted play pay the same price and obey the same occupancy rules.
 */

const ISLAND_SPAN = 3;  // islands are 3x3 blocks anchored at their top-left { x, y }

/** Does any island cover this grid cell? */
function isIslandCell(board, x, y) {
  return board.islands.some(
    island =>
      x >= island.x && x < island.x + ISLAND_SPAN &&
      y >= island.y && y < island.y + ISLAND_SPAN
  );
}

/** Is this water cell free of every bridge already on the board? */
function isCellFree(gameState, cell) {
  for (const bridge of gameState.bridges) {
    if (!bridge.cells) continue;
    for (const existing of bridge.cells) {
      if (existing.x === cell.x && existing.y === cell.y) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Every straight, island-free route a bridge on this connection could take
 * Returns an array of cell arrays, one per lane, ordered from the lowest row
 * (horizontal) or column (vertical) upwards. Empty if the two islands are not
 * separated along a shared row or column, which means the connection cannot be
 * bridged in a straight line at all - see the note in getValidActions().
 */
export function getBridgeLanes(gameState, connectionId) {
  const connection = getConnection(gameState, connectionId);
  if (!connection) return [];

  const board = gameState.board;
  const a = getIsland(board, connection.from);
  const b = getIsland(board, connection.to);
  if (!a || !b) return [];

  const lanes = [];

  const sharedRowLo = Math.max(a.y, b.y);
  const sharedRowHi = Math.min(a.y + ISLAND_SPAN - 1, b.y + ISLAND_SPAN - 1);
  const sharedColLo = Math.max(a.x, b.x);
  const sharedColHi = Math.min(a.x + ISLAND_SPAN - 1, b.x + ISLAND_SPAN - 1);

  const separatedInX = a.x + ISLAND_SPAN <= b.x || b.x + ISLAND_SPAN <= a.x;
  const separatedInY = a.y + ISLAND_SPAN <= b.y || b.y + ISLAND_SPAN <= a.y;

  if (sharedRowLo <= sharedRowHi && separatedInX) {
    // Horizontal: one lane per shared row
    const left = a.x < b.x ? a : b;
    const right = a.x < b.x ? b : a;
    for (let y = sharedRowLo; y <= sharedRowHi; y++) {
      const cells = [];
      for (let x = left.x + ISLAND_SPAN; x < right.x; x++) {
        cells.push({ x, y });
      }
      lanes.push(cells);
    }
  } else if (sharedColLo <= sharedColHi && separatedInY) {
    // Vertical: one lane per shared column
    const top = a.y < b.y ? a : b;
    const bottom = a.y < b.y ? b : a;
    for (let x = sharedColLo; x <= sharedColHi; x++) {
      const cells = [];
      for (let y = top.y + ISLAND_SPAN; y < bottom.y; y++) {
        cells.push({ x, y });
      }
      lanes.push(cells);
    }
  }

  // Discard lanes that would run over a third island, and lanes with no water
  // at all (two touching islands cannot have a bridge built between them).
  return lanes.filter(
    cells => cells.length > 0 && cells.every(cell => !isIslandCell(board, cell.x, cell.y))
  );
}

/**
 * The cells a bridge built on this connection right now would occupy
 * Picks the first lane no existing bridge is sitting in. Returns null when
 * there is no buildable route - either the connection has no straight line
 * (a board-data problem) or every lane is blocked by another bridge.
 */
export function getBridgeCells(gameState, connectionId) {
  const lanes = getBridgeLanes(gameState, connectionId);
  for (const cells of lanes) {
    if (cells.every(cell => isCellFree(gameState, cell))) {
      return cells;
    }
  }
  return null;
}

/**
 * Get every bridge that touches the given island
 * Resolves each bridge's connection so island IDs are never parsed out of the ID string
 */
function getBridgesOnIsland(gameState, islandId) {
  return gameState.bridges.filter(bridge => {
    const conn = getConnection(gameState, bridge.connectionId);
    if (!conn) return false;
    return conn.from === islandId || conn.to === islandId;
  });
}

/**
 * B2 (§5.4 req. 2): how many BRIDGE PIECES touch this island, every owner
 * counted.
 *
 * Dean, 26 July 2026: *"it is the number of unique bridges — the length of these
 * bridges is not relevant."* So a 4-cell bridge counts once, and two bridges
 * stacked on the same island pair count twice. This is the same count festival
 * scoring uses; the festival requirement is not a special case.
 */
export function countBridgesOnIsland(gameState, islandId) {
  return getBridgesOnIsland(gameState, islandId).length;
}

/**
 * Pieces per player on an island: workers + bridges touching it + pagoda floors,
 * as one undifferentiated pool per owner. Returns { playerId: count }.
 *
 * This is the pool a festival PAYS OUT on (§6 step 2), and since BAL-18 that is
 * all it is. It used to also decide who was allowed to call the festival — the
 * old getIslandMajority(), which returned the leaders on this count; that rule
 * is gone, so no caller may reintroduce a legality test from these numbers.
 */
export function getIslandPieceCounts(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  const pieces = {};

  for (const playerId in islandState.workers) {
    pieces[playerId] = (pieces[playerId] || 0) + (islandState.workers[playerId] || 0);
  }

  for (const bridge of getBridgesOnIsland(gameState, islandId)) {
    pieces[bridge.ownerId] = (pieces[bridge.ownerId] || 0) + 1;
  }

  for (const floor of islandState.pagoda.floors) {
    pieces[floor.playerId] = (pieces[floor.playerId] || 0) + 1;
  }

  return pieces;
}

/**
 * The Firefly Bonus for the festival caller
 * B3 (§6.3): FESTIVAL.fireflyBonusPerWorker VP (BAL-31: 1) for every worker of
 * ANY owner standing on the FESTIVAL ISLAND ITSELF, plus the same for every
 * worker of any owner on an island exactly one
 * bridge away. The workers on the island were previously omitted, which quietly
 * halved the bonus on a busy island; they score the island's base rate AND the
 * firefly rate, because they are two different awards (the base rate is paid to
 * every player, the firefly bonus only to the caller). An island reachable only
 * by two or more bridges contributes nothing - only direct neighbours are
 * counted, so the "exactly one bridge" reading is honoured by never walking past
 * depth 1.
 *
 * Each bridge's connection is resolved through getConnection() and its from/to
 * compared. It used to be prefiltered with
 * `bridge.connectionId.includes(festivalIslandId)`, which is the same fragile
 * id-string parsing removed elsewhere in this file: it happens to work only
 * because every island id on the current boards is a unique substring, and it
 * would silently over-count the moment one id contained another (S1 vs S12).
 */
/**
 * Every distinct island exactly one bridge away from the given island
 * Returned as an array of island ids. A connection from an island to itself is
 * excluded, so the island never counts as its own neighbour. Shared by the
 * Firefly Bonus and by the festivalInvited2Islands event flag, so the two can
 * never drift apart on what "one bridge away" means.
 */
function getIslandsOneBridgeAway(gameState, islandId) {
  const adjacent = new Set();

  for (const bridge of gameState.bridges) {
    const conn = getConnection(gameState, bridge.connectionId);
    if (!conn) continue;
    if (conn.from !== islandId && conn.to !== islandId) continue;

    const otherIsland = conn.from === islandId ? conn.to : conn.from;
    if (otherIsland === islandId) continue;
    adjacent.add(otherIsland);
  }

  return [...adjacent];
}

function calculateFireflyBonus(gameState, festivalIslandId, festivalCallerId) {
  let bonusVP = 0;
  // B3: the festival island itself counts, then every island one bridge away.
  const adjacent = [festivalIslandId, ...getIslandsOneBridgeAway(gameState, festivalIslandId)];

  // Count workers on those islands (at the flat rate, whoever owns them)
  for (const islandId of adjacent) {
    const islandState = gameState.islands[islandId];
    if (!islandState) continue;
    for (const playerId in islandState.workers) {
      const count = islandState.workers[playerId] || 0;
      bonusVP += count * FESTIVAL.fireflyBonusPerWorker;
    }
  }

  return bonusVP;
}

/**
 * Which bridge does this player cross to get from `from` to `to`?
 *
 * B10 allows up to 3 bridges on one island pair, and R3 makes OWNERSHIP decide
 * whether the hop is free, so "the bridge on this connection" is no longer a
 * well-defined thing. The rule: THE MOVER ALWAYS USES THEIR OWN BRIDGE IF ONE IS
 * THERE. Only if they own none on that connection do they pay a toll, and then
 * to the owner of one of the bridges that are there.
 *
 * Without this the answer depended on the insertion order of gameState.bridges -
 * build a parallel bridge of your own next to a rival's and you might still be
 * charged to cross your own connection.
 *
 * Returns { own: boolean, ownerId } or null when no bridge spans the pair.
 */
function findCrossingBridge(gameState, playerId, from, to) {
  let rival = null;

  for (const bridge of gameState.bridges) {
    const conn = getConnection(gameState, bridge.connectionId);
    if (!conn) continue;
    if (!((conn.from === from && conn.to === to) || (conn.from === to && conn.to === from))) continue;

    // Own bridge wins outright — stop looking.
    if (String(bridge.ownerId) === String(playerId)) {
      return { own: true, ownerId: bridge.ownerId };
    }
    if (!rival) rival = { own: false, ownerId: bridge.ownerId };
  }

  return rival;
}

/**
 * Validate ONE movement of a Move 3 batch against R3 — see the block comment on
 * move3() for the rule itself.
 *
 * workerCounts: optional { islandId: { playerId: count } } overlay used by move3()
 * so a batch of movements is validated against the counts as they will be, not
 * as they were before the batch started. Defaults to the live island counts.
 */
function validateWorkerPath(gameState, playerId, path, workerCounts = null) {
  let tollCost = 0;
  // One entry PER BRIDGE CROSSED, not per owner. This used to be a Set, so a
  // path crossing two bridges owned by the same opponent charged the mover 2
  // coins and paid the owner 1 - a coin vanished from the economy every time.
  // An array also keeps this path free of Sets, like the D4 penalty-paid fix.
  const tollsOwed = [];

  for (let i = 0; i < path.length - 1; i++) {
    const from = path[i];
    const to = path[i + 1];

    const crossing = findCrossingBridge(gameState, playerId, from, to);
    if (!crossing) {
      return { valid: false, reason: `No bridge between ${from} and ${to}` };
    }

    if (crossing.own) continue;

    // R3: an opponent's bridge is a movement all by itself. A path that crosses
    // one and then keeps going is not one movement, so it is refused outright
    // rather than being quietly re-costed - splitting it here would spend more
    // of the three movements than the caller asked for.
    if (path.length > 2) {
      return {
        valid: false,
        reason:
          `${from} -> ${to} crosses an opponent's bridge, so it must be a movement of its own. ` +
          `Split this path into separate movements: one per run of your own bridges, ` +
          `one per opponent bridge crossed.`,
      };
    }

    tollCost++;
    tollsOwed.push(crossing.ownerId);
  }

  // Check worker cap on destination island
  // The cap is shared across all players (a "full island" cannot be passed through)
  // Starter islands have no size and are uncapped
  const destIslandId = path[path.length - 1];
  const destIslandState = gameState.islands[destIslandId];
  const destSize = destIslandState && destIslandState.tile ? destIslandState.tile.size : null;
  const sizeInfo = destSize ? ISLAND_SIZES[destSize] : null;

  if (sizeInfo && typeof sizeInfo.workerCap === 'number') {
    const destWorkers = (workerCounts && workerCounts[destIslandId]) || destIslandState.workers;
    let destWorkerTotal = 0;
    for (const id in destWorkers) {
      destWorkerTotal += destWorkers[id] || 0;
    }
    if (destWorkerTotal + 1 > sizeInfo.workerCap) {
      return { valid: false, reason: `Destination island ${destIslandId} is full (cap ${sizeInfo.workerCap})` };
    }
  }

  return { valid: true, tollCost, tollsOwed };
}

/**
 * Award a water bonus to the player
 * connection: the connection the bridge that collected this bonus was built on.
 *
 * R7: a worker recruited from a `W` water tile is placed on EITHER OF THE TWO
 * ISLANDS THE NEW BRIDGE CONNECTS, the player's choice - not dumped on the
 * connection's nominal `to` end, which is just whichever way round the board
 * data happens to list the pair. The engine cannot make that choice, so it
 * records turnState.pendingBridgeRecruit and the UI places the worker.
 */
function collectWaterBonus(gameState, player, bonus, connection = null) {
  switch (bonus.type) {
    case '$2':
    case '5VP':
    case '7VP':
      // Coins and VP are collected immediately
      if (bonus.reward === 'coins') {
        adjustCoins(gameState, player, bonus.amount, 'waterCoins');
      } else if (bonus.reward === 'vp') {
        player.score += bonus.amount;
        emit(gameState, EV.VP, { playerId: player.id, amount: bonus.amount, source: 'water' });
      }
      break;

    case 'W':
      // R7: owed to one of the two ends of the new bridge. `count` accumulates
      // so a single bridge crossing two `W` tiles owes two workers over the same
      // pair of islands. With no connection to attach it to (a caller outside
      // bridge building) the worker just goes back to the personal supply.
      if (connection) {
        const pending = gameState.turnState.pendingBridgeRecruit;
        if (pending && pending.islands[0] === connection.from && pending.islands[1] === connection.to) {
          pending.count += 1;
        } else {
          gameState.turnState.pendingBridgeRecruit = {
            count: 1,
            islands: [connection.from, connection.to],
          };
        }
      } else {
        player.workersInPersonalSupply += 1;
      }
      break;

    case 'PG':
      // Private goal card - draw the top card of the undealt private goal deck
      // (createGame seeds availablePrivateGoals from dealPrivateGoals().remaining)
      if (gameState.availablePrivateGoals && gameState.availablePrivateGoals.length > 0) {
        player.privateGoals.push(gameState.availablePrivateGoals.shift());
      }
      break;
  }
}

function getConnection(gameState, connectionId) {
  // Helper to get a connection object (not exported from boards.js)
  if (!gameState || !gameState.board || !gameState.board.connections) return null;
  return gameState.board.connections.find(c => c.id === connectionId);
}

/**
 * TURN-STATE GATING for getValidActions()
 *
 * A turn is one main action (bridge / pagoda / festival / move3) plus at most
 * one side action (complete a goal / Lucky Fish). getValidActions() used to
 * ignore the flags and keep offering spent actions, so every caller had to
 * re-filter; the gate lives here now instead.
 *
 * Since R4 deleted the public-goal reward tiles, the ONLY way to get a second
 * main action is a Lucky Fish, which records the single action type it paid for.
 *
 * Turn state only describes the player currently on turn: a query about anyone
 * else is answered ungated, so callers can still ask "what could this opponent
 * do?" without getting the current player's spent flags applied to them.
 */
function canTakeMainAction(gameState, playerId, actionType) {
  if (playerId !== gameState.currentPlayerIndex) return true;

  const turnState = gameState.turnState || {};
  if (!turnState.mainActionDone) return true;

  // spendLuckyFish() records the one main action type it was paid for
  if (turnState.pendingLuckyFishAction === actionType) return true;

  return false;
}

function canTakeSideAction(gameState, playerId) {
  if (playerId !== gameState.currentPlayerIndex) return true;
  return !(gameState.turnState || {}).sideActionDone;
}

/**
 * Get all valid actions for a player on their turn
 * Returns array of action objects the player can take
 */
export function getValidActions(gameState, playerId) {
  const actions = [];
  const player = gameState.players[playerId];

  if (!player) {
    return actions;
  }

  const canFestival = canTakeMainAction(gameState, playerId, MAIN_ACTIONS.HOLD_FESTIVAL);
  const canBridge = canTakeMainAction(gameState, playerId, MAIN_ACTIONS.BUILD_BRIDGE);
  const canPagoda = canTakeMainAction(gameState, playerId, MAIN_ACTIONS.BUILD_PAGODA);
  const canMove3 = canTakeMainAction(gameState, playerId, MAIN_ACTIONS.MOVE_3);
  const canSideAction = canTakeSideAction(gameState, playerId);

  // Festival actions - for each island the player has a worker on that meets
  // the three structural requirements (BAL-18 removed the majority test)
  for (const islandId in gameState.islands) {
    if (!canFestival) break;

    const island = getIsland(gameState.board, islandId);
    const islandState = gameState.islands[islandId];

    if (!island || island.isStarter) continue;

    // An island that has already hosted a festival is closed to further ones
    // (Dean, Q12 — see the settled-rule note in holdFestival()). Offering it
    // here would only produce an action the engine then refuses.
    if (islandState.pagoda.sorinCapped) continue;

    const playerWorkers = islandState.workers[playerId] || 0;
    if (playerWorkers === 0) continue;

    // B1/R9 and B2 — mirror holdFestival()'s two structural requirements, so the
    // list never offers an action the engine will immediately refuse.
    const pagodaHeight = islandState.pagoda.floors.length;
    const sizeInfo = islandState.tile && islandState.tile.size ? ISLAND_SIZES[islandState.tile.size] : null;
    const minHeight = sizeInfo && typeof sizeInfo.minFestivalHeight === 'number' ? sizeInfo.minFestivalHeight : 0;
    if (pagodaHeight < minHeight) continue;
    // B2 counts bridge PIECES touching the island, any owner, any length — see
    // holdFestival().
    if (countBridgesOnIsland(gameState, islandId) < pagodaHeight) continue;

    // BAL-18: no majority test. Height, bridges and a worker of your own are
    // the whole of §5.4 now, and all three are checked above.
    actions.push({
      type: 'festival',
      islandId,
      description: `Hold festival on ${islandId}`,
    });
  }

  // Bridge actions - for each valid connection where player has worker.
  //
  // There is no separate "would this bridge cross another?" test, and there
  // does not need to be. Bridges are one cell wide and strictly axis-aligned on
  // the same integer grid, so two bridges that cross geometrically must share a
  // grid cell. Cell occupancy - enforced by getBridgeCells() here and again by
  // buildBridge() - is therefore the real Hashiwokakero constraint, and it
  // catches crossings and overlaps alike. (This replaces wouldBridgeCross(),
  // which was a stub that always returned false. See D9.)
  //
  // Each action carries the cells the bridge would occupy, because cost is
  // 1 token + 1 coin per cell: an action without cells is a free bridge.
  if (canBridge && gameState.board.connections) {
    for (const connection of gameState.board.connections) {
      const fromWorkers = gameState.islands[connection.from]?.workers[playerId] || 0;
      const toWorkers = gameState.islands[connection.to]?.workers[playerId] || 0;

      if (fromWorkers === 0 && toWorkers === 0) continue;

      // B10 (§5.1): up to THREE bridges may share an island pair, so keep
      // offering the connection until it is full. This used to stop at the
      // first bridge, which made parallel bridges unreachable for bots and for
      // the "2 bridges on the same pair" private goal.
      const bridgesHere = gameState.bridges.filter(b => b.connectionId === connection.id).length;
      if (bridgesHere >= MAX_BRIDGES_PER_CONNECTION) continue;

      // No free lane: every route is blocked by an existing bridge (or the
      // connection has no straight line at all, which is a board-data defect -
      // 18-island I-L, J-M and L-P are diagonal and cannot be bridged).
      const cells = getBridgeCells(gameState, connection.id);
      if (!cells) continue;

      // Must be affordable, or buildBridge() would only throw
      if (player.bridgeTokensRemaining < cells.length || player.coins < cells.length) continue;

      actions.push({
        type: 'bridge',
        connectionId: connection.id,
        cells,
        description: `Build bridge ${connection.id} (${cells.length} cells)`,
      });
    }
  }

  // Pagoda actions - for each island with worker and space
  for (const islandId in gameState.islands) {
    if (!canPagoda) break;

    const island = getIsland(gameState.board, islandId);
    const islandState = gameState.islands[islandId];

    if (!island) continue;

    // B4 (§5.2): never on a start island
    if (island.isStarter) continue;

    const playerWorkers = islandState.workers[playerId] || 0;
    if (playerWorkers > 0 && player.pagodaFloorsRemaining > 0) {
      if (!islandState.pagoda.sorinCapped && islandState.pagoda.floors.length < 5) {
        actions.push({
          type: 'pagoda',
          islandId,
          description: `Build pagoda on ${islandId}`,
        });
      }
    }
  }

  // Public goal completion - only stacks whose top card the player actually
  // meets, and only while the one side action of the turn is still unspent.
  // Classic mode only - race mode has no stacks and offers claimRaceGoal below.
  const raceMode = isRaceMode(gameState);
  for (let i = 0; canSideAction && !raceMode && i < gameState.publicGoalStacks.length; i++) {
    const stack = gameState.publicGoalStacks[i];
    if (stack.cards.length === 0) continue;

    const card = stack.cards[0];
    if (isGoalAchieved(gameState, playerId, card.condition)) {
      actions.push({
        type: 'completePublicGoal',
        stackIndex: i,
        description: `Complete public goal from ${stack.type}`,
      });
    }
  }

  // Race goal claims (race mode only). One action per claimable card while the
  // player has workers in supply (fromIslandId: null); once the supply is empty,
  // one action per island the player has a worker on, since which worker pays
  // is then the player's choice.
  if (canSideAction && raceMode) {
    const payouts = getRaceGoalPayouts(gameState.players.length);
    (gameState.raceGoals || []).forEach((card, goalIndex) => {
      if (getRaceGoalClaimBlock(gameState, playerId, goalIndex) !== null) return;
      const vp = payouts[card.claims.length];
      if ((player.workersInPersonalSupply || 0) > 0) {
        actions.push({
          type: 'claimRaceGoal',
          goalIndex,
          fromIslandId: null,
          description: `Claim public goal ${card.name} (${vp} VP)`,
        });
        return;
      }
      for (const islandId in gameState.islands) {
        if ((gameState.islands[islandId].workers[playerId] || 0) < 1) continue;
        actions.push({
          type: 'claimRaceGoal',
          goalIndex,
          fromIslandId: islandId,
          description: `Claim public goal ${card.name} (${vp} VP) with a worker from ${islandId}`,
        });
      }
    });
  }

  // Private goal completion - completed goals are spliced out of privateGoals,
  // so everything still in hand is claimable if its condition is met
  // TODO(Q7): placeholder string conditions are unverifiable, so they all pass
  for (let i = 0; canSideAction && i < player.privateGoals.length; i++) {
    const goal = player.privateGoals[i];
    if (isGoalAchieved(gameState, playerId, goal.condition)) {
      actions.push({
        type: 'completePrivateGoal',
        goalIndex: i,
        description: `Complete private goal`,
      });
    }
  }

  // Prosperity (§5.5, BAL-29) — a SIDE action, taken by placing a Lucky Fish on
  // the board's Prosperity area.
  //
  // Gated on the SIDE ACTION and on FISH IN HAND. Not on canMainAction — a
  // player who has already built still gets this — and not on being poor: the
  // rule only works as a decision if a player with a board full of options is
  // offered it and declines.
  //
  // A pending Lucky Fish action is not a reason to withhold it. That exclusion
  // existed because Prosperity was a MAIN action and a fish may not buy one of
  // those; the two are unrelated now. In practice spendLuckyFish() has already
  // closed the side action by then, so `canSideAction` covers it anyway — which
  // is the point of gating on the slot rather than on a flag.
  //
  // `PROSPERITY.freeAction` is the rejected no-slot arm; mirrored here because a
  // menu that disagrees with the engine makes the AI loop retry forever — bug
  // ffbug-20260801-164532-w780, exactly.
  if ((canSideAction || PROSPERITY.freeAction)
      && (player.fish || 0) >= PROSPERITY.fishCost) {
    actions.push({
      // A STRING LITERAL, deliberately, like every other action in this
      // function. tests/sim/driver-check.mjs works out what the engine can
      // propose by regexing this function's source for `type: '...'`, so a
      // constant here reads as "the engine never constructs prosperity" and
      // fails the driver cross-check. See SIDE_ACTIONS in rules.js for the
      // canonical name.
      type: 'prosperity',
      description: `Take ${prosperityPayout(gameState, playerId)} coins `
        + `for ${PROSPERITY.fishCost} Lucky Fish (side action)`,
    });
  }

  // Spend a Lucky Fish (§7.4 option 1, R1/B8) — a side action that buys ONE
  // extra main action.
  //
  // R1: the price is read off THIS player's own `fishPlaced` (3 / 5 / 7), so a
  // player with fish in hand but not the coins for their own next Palace slot is
  // not offered it. WHICH main action the fish buys is the caller's to choose and
  // the caller's to perform — spendLuckyFish() only pays for it.
  if (canSideAction) {
    const fishPlaced = player.fishPlaced || 0;
    const fishCost = LUCKY_FISH_COSTS[fishPlaced];

    if (fishCost !== undefined && (player.fish || 0) > 0 && player.coins >= fishCost) {
      actions.push({
        type: 'luckyFish',
        cost: fishCost,
        description: `Spend a Lucky Fish (${fishCost} coins) for an extra main action`,
      });
    }
  }

  // Move 3 - available only if a worker can actually GO somewhere. Owning
  // workers is not enough: with no bridge to cross (turn one, every time) the
  // action would spend the whole main action on nothing.
  if (canMove3 && getMove3BlockReason(gameState, playerId) === null) {
    actions.push({
      type: 'move3',
      description: 'Move workers',
    });
  }

  // End turn - always available
  actions.push({
    type: 'endTurn',
    endTurn: true,
    description: 'End turn',
  });

  return actions;
}
