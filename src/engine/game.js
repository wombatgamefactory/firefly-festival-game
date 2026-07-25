/**
 * Core game engine for Firefly Festival
 * Pure functions - no DOM references, fully testable
 */

import { BOARD_12, BOARD_18, getIsland, getWaterBonus, getStarterIslands, createIslandTileDeck, assignIslandTiles } from './boards.js';
import {
  PLAYER_COLORS,
  STARTING_RESOURCES,
  BOARD_FOR_PLAYER_COUNT,
  GAME_PHASES,
  MAIN_ACTIONS,
  SIDE_ACTIONS,
  ISLAND_SIZES,
  CROW,
  FESTIVAL,
  createPublicGoalStacks,
  dealPrivateGoals,
} from './rules.js';
import { applyEndGameBonuses } from './scoring.js';
import { checkGoalCondition } from './goal-conditions.js';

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
 *   pendingFreePagoda      boolean  'pagoda1' reward tile — the player may run
 *                                   one extra buildPagoda() at no floor cost.
 *   pendingMove3           boolean  'move3' reward tile — the player may run one
 *                                   extra move3() without spending a main action.
 *   pendingRecruit         number   'recruit2' reward tile — this many workers to
 *                                   place from the personal supply (0 = none).
 *   pendingLuckyFishAction string   spendLuckyFish() has been paid for; this is
 *                          |null    the MAIN_ACTIONS value the player must now
 *                                   perform as their extra main action.
 *
 * A flag is a permission, not a completed effect: nothing is scored or moved
 * until the UI calls back into the engine.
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
 *   fishRestoredToThree        boolean  regained fish up to 3 at a festival
 *                                       (i.e. actually gained at least 1)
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
    fishRestoredToThree: false,
    twoWaterBonusesOneBridge: false,
    publicGoalsClaimed: 0,
  };
}

/**
 * Create a new game with the given player configurations
 * playerConfigs = [{ isHuman, name, color, aiDifficulty }, ...]
 */
export function createGame(playerConfigs, boardConfig = null) {
  const playerCount = playerConfigs.length;

  // Select board if not provided
  if (!boardConfig) {
    const boardName = BOARD_FOR_PLAYER_COUNT[playerCount];
    boardConfig = boardName === '12-island' ? BOARD_12 : BOARD_18;
  }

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
  const { playerGoals, remaining: remainingPrivateGoals } = dealPrivateGoals(playerCount);

  // Initialize players
  const players = playerConfigs.map((config, idx) => ({
    id: idx,
    name: config.name,
    isHuman: config.isHuman,
    color: config.color || PLAYER_COLORS[idx],
    aiDifficulty: config.aiDifficulty || 'easy',
    coins: STARTING_RESOURCES.coins,
    fish: STARTING_RESOURCES.fish,
    score: 0,
    pagodaFloorsRemaining: STARTING_RESOURCES.pagodaFloors,
    workersInPersonalSupply: STARTING_RESOURCES.workersInSupply,
    bridgeTokensRemaining: STARTING_RESOURCES.bridgeTokens,
    privateGoals: playerGoals[idx] || [],
    privateGoalsCompleted: [],
    holdsKarasu: false,  // Crow token
    // Event-triggered private goals — see the comment block above createGame()
    eventFlags: createEventFlags(),
  }));

  // Place starting workers on starter islands (S1 and S2)
  const starterIslands = getStarterIslands(boardConfig);
  for (let i = 0; i < playerCount; i++) {
    for (const starterIsland of starterIslands) {
      islands[starterIsland.id].workers[i] = 2;
      players[i].workersInPersonalSupply -= 2;
    }
  }

  // Create public goal stacks
  const publicGoalStacks = createPublicGoalStacks();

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
      pendingFreePagoda: false,       // set by the 'pagoda1' goal reward tile
      pendingMove3: false,            // set by the 'move3' goal reward tile
      pendingRecruit: 0,              // set by the 'recruit2' goal reward tile
      pendingLuckyFishAction: null,   // set by spendLuckyFish()
    },
    publicGoalStacks,
    availablePrivateGoals: remainingPrivateGoals,  // draw deck for `PG` water tiles
    crowHolder: null,                 // playerId or null
    crowPenaltyPaid: [],              // playerIds who paid the -4 VP penalty (array, not Set: must survive JSON round-trip for undo)
    sorinSupply: boardConfig.sorinCount,
    luckyFishTrack: [null, null, null],  // spaces filled with playerIds (or null)
    turnCount: 0,
    endGameTriggered: false,          // an end condition has fired; finish the round
    endGameTriggeredBy: null,         // playerIndex whose turn it was when it fired
    gameOver: false,
    gameOverReason: null,             // 'sorin' | 'pagoda' | 'goals'
    finalScoresApplied: false,        // guards calculateFinalScores against running twice
  };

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

  // No cells supplied (bots, scripted play): work out the geometry here rather
  // than letting the bridge cost nothing and skip the occupancy check.
  if (!cells || cells.length === 0) {
    cells = getBridgeCells(gameState, connectionId);
    if (!cells) {
      throw new Error(`No unobstructed route for a bridge on ${connectionId}`);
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
  player.coins -= cellCount;

  // Collect water bonuses: only if bridge cells are placed exactly on bonus tiles
  let bonusesCollected = 0;
  if (cells && cells.length > 0) {
    for (const cell of cells) {
      const bonus = getWaterBonus(gameState.board, cell.x, cell.y);
      if (bonus) {
        collectWaterBonus(gameState, player, bonus, connection.to);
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
    throw new Error('This island has already hosted a festival — no further pagoda floors (its pagoda is capped)');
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

  // Gain coins based on island size
  const coinReward = islandState.tile.size === 'small' ? 1 : islandState.tile.size === 'medium' ? 2 : 3;
  player.coins += coinReward;

  gameState.turnState.mainActionDone = true;

  // Placing your last pagoda floor is an end-game trigger. Check it here so the
  // trigger is attributed to the player who placed it, not to whoever is on turn
  // by the time the UI next calls checkEndGame().
  checkEndGame(gameState);
}

/**
 * Hold a festival on an island
 * This is the most complex action - handles majority check and scoring for all players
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

  // Validate: player has majority (ties OK)
  const majority = getIslandMajority(gameState, islandId);
  if (!majority.leaders.includes(player.id)) {
    throw new Error('Must have the majority of pieces on the island');
  }

  // === SCORING ===
  const vpScored = {};
  for (let i = 0; i < gameState.players.length; i++) {
    vpScored[i] = 0;
  }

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
  }

  // Festival caller gets Firefly Bonus: 2 VP per worker on islands directly connected by exactly 1 bridge
  const fireflyVP = calculateFireflyBonus(gameState, islandId, player.id);
  vpScored[player.id] += fireflyVP;

  // Apply scores
  for (const pidx in vpScored) {
    gameState.players[parseInt(pidx)].score += vpScored[pidx];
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
  // Only the SUPPLY DECREMENT is conditional - you cannot take a Sorin that is
  // not there, and an exhausted supply is an end-game trigger, so double-counting
  // past zero would corrupt the game clock.
  islandState.pagoda.sorinCapped = true;
  if (gameState.sorinSupply > 0) {
    gameState.sorinSupply--;
  }

  // 2. Replenish fish to 3 for players with workers on the island
  const callerFishBefore = player.fish;
  for (const pidx in islandState.workers) {
    const count = islandState.workers[pidx] || 0;
    if (count > 0) {
      gameState.players[parseInt(pidx)].fish = STARTING_RESOURCES.fish;
    }
  }

  // 3. Reset Lucky Fish track for players who had workers on this island
  for (const pidx in islandState.workers) {
    const count = islandState.workers[pidx] || 0;
    if (count > 0) {
      // Clear this player's fish from the track
      for (let i = 0; i < gameState.luckyFishTrack.length; i++) {
        if (gameState.luckyFishTrack[i] === parseInt(pidx)) {
          gameState.luckyFishTrack[i] = null;
        }
      }
    }
  }

  // 4. Record the event flags several private goal cards are judged on.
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
    // "Fewest workers of any player present." Ties COUNT - the same reading as
    // the majority rule, where you need only that nobody has MORE than you.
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

  // Step 2 above set the caller's fish to 3; this only counts if they were
  // actually short and therefore gained at least one.
  if (player.fish > callerFishBefore) {
    flags.fishRestoredToThree = true;
  }

  gameState.turnState.mainActionDone = true;

  // Check end-game condition
  checkEndGame(gameState);
}

/**
 * Move up to 3 workers
 * movements = [{ workerId, path: [islandId, islandId, ...] }, ...]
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

    player.coins -= move.tollCost;
    for (const ownerIdx of move.tollsOwed) {
      gameState.players[ownerIdx].coins += 1;
    }
  }

  gameState.turnState.mainActionDone = true;
}

/**
 * Complete a public goal
 */
export function completePublicGoal(gameState, stackIndex) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const stack = gameState.publicGoalStacks[stackIndex];

  if (!stack || stack.cards.length === 0) {
    throw new Error('No cards in this goal stack');
  }

  const card = stack.cards[0];

  // The card's condition must actually be met right now
  if (!isGoalAchieved(gameState, player.id, card.condition)) {
    throw new Error(`Goal not met: ${card.text || stack.name} (${card.label ?? card.condition?.value ?? ''})`);
  }

  player.score += card.vp;

  // Apply reward tile. Rewards that need a choice from the player are recorded
  // as pending-action flags for the UI to consume - see the comment block above
  // createGame(). endTurn() clears them whether or not the UI honoured them.
  if (stack.rewardTile === 'move3') {
    // Bonus Move 3 action: the engine cannot pick the workers or the paths.
    gameState.turnState.pendingMove3 = true;
  } else if (stack.rewardTile === 'recruit2') {
    // Recruit 2 workers: the engine cannot pick the islands to place them on.
    gameState.turnState.pendingRecruit = (gameState.turnState.pendingRecruit || 0) + 2;
  } else if (stack.rewardTile === 'coins3') {
    player.coins += 3;
  } else if (stack.rewardTile === 'pagoda1') {
    // D10: the reward is placing one floor for FREE, not getting a floor back.
    // The engine cannot prompt for a location, so flag it and let the UI honour
    // it by running an extra buildPagoda() for this player before the turn ends.
    // The UI MUST consume this flag; it is cleared by endTurn() either way.
    gameState.turnState.pendingFreePagoda = true;
  }

  // Move card to completed
  stack.completed.push(card);
  stack.cards.shift();

  // Event flag: cumulative count of public goal cards claimed — see createGame()
  player.eventFlags.publicGoalsClaimed++;

  gameState.turnState.sideActionDone = true;

  checkEndGame(gameState);
}

/**
 * Complete a private goal
 * rewardChoice = 'coins' | 'worker'
 */
export function completePrivateGoal(gameState, goalIndex, rewardChoice) {
  const player = gameState.players[gameState.currentPlayerIndex];

  if (goalIndex < 0 || goalIndex >= player.privateGoals.length) {
    throw new Error('Invalid private goal index');
  }

  const goal = player.privateGoals[goalIndex];

  if (!isGoalAchieved(gameState, player.id, goal.condition)) {
    throw new Error(`Private goal not met: ${goal.condition}`);
  }

  player.score += goal.vp;

  if (rewardChoice === 'coins') {
    player.coins += 2;
  } else if (rewardChoice === 'worker') {
    // Recruit 1 — place from existing supply, same convention as 'recruit2'.
    gameState.turnState.pendingRecruit = (gameState.turnState.pendingRecruit || 0) + 1;
  } else {
    throw new Error('Invalid reward choice');
  }

  player.privateGoalsCompleted.push(goal);
  player.privateGoals.splice(goalIndex, 1);

  gameState.turnState.sideActionDone = true;
}

/**
 * Take the Crow token (Karasu)
 * bonusChoice = 'recruit2' | 'coins3'
 */
export function takeCrowGoal(gameState, bonusChoice) {
  const player = gameState.players[gameState.currentPlayerIndex];

  // Check if this is the first time taking the crow
  // crowPenaltyPaid is an array, not a Set, so it survives the JSON round-trip
  // the undo system uses
  const isFirstTime = !gameState.crowPenaltyPaid.includes(player.id) && gameState.crowHolder !== player.id;

  if (isFirstTime) {
    player.score -= CROW.firstTimePenalty;  // -4 VP
    gameState.crowPenaltyPaid.push(player.id);
  }

  // Remove from previous holder (if any)
  if (gameState.crowHolder !== null && gameState.crowHolder !== player.id) {
    const prevHolder = gameState.players[gameState.crowHolder];
    prevHolder.holdsKarasu = false;
  }

  // Assign to current player
  gameState.crowHolder = player.id;
  player.holdsKarasu = true;

  // Apply bonus
  if (bonusChoice === 'recruit2') {
    // Recruit = PLACE workers from your existing supply onto islands you occupy;
    // it does not grant new ones. Use the same pending-flag convention as the
    // 'recruit2' reward tile so the UI performs one placement flow for both.
    gameState.turnState.pendingRecruit = (gameState.turnState.pendingRecruit || 0) + 2;
  } else if (bonusChoice === 'coins3') {
    player.coins += 3;
  } else {
    throw new Error('Invalid bonus choice');
  }

  gameState.turnState.sideActionDone = true;
}

/**
 * Spend coins to return the Crow to the board
 */
export function spendCoinsReturnCrow(gameState) {
  const player = gameState.players[gameState.currentPlayerIndex];

  if (!player.holdsKarasu) {
    throw new Error('Player does not hold the Crow');
  }

  if (player.coins < CROW.returnCost) {
    throw new Error(`Not enough coins (need ${CROW.returnCost}, have ${player.coins})`);
  }

  player.coins -= CROW.returnCost;
  player.holdsKarasu = false;
  gameState.crowHolder = null;
}

/**
 * Spend a Lucky Fish to take an extra main action
 */
export function spendLuckyFish(gameState, extraMainAction) {
  const player = gameState.players[gameState.currentPlayerIndex];

  // Validate the extra action type FIRST. This used to be checked at the very
  // end, after the coins, the fish and the track slot had already been spent,
  // so a bad action type left the player charged for nothing.
  if (![MAIN_ACTIONS.BUILD_BRIDGE, MAIN_ACTIONS.BUILD_PAGODA, MAIN_ACTIONS.HOLD_FESTIVAL].includes(extraMainAction)) {
    throw new Error('Invalid extra action (cannot use Move 3 or Complete Goal as Lucky Fish action)');
  }

  // Find first empty slot in Lucky Fish track
  let slotIndex = -1;
  for (let i = 0; i < gameState.luckyFishTrack.length; i++) {
    if (gameState.luckyFishTrack[i] === null) {
      slotIndex = i;
      break;
    }
  }

  if (slotIndex === -1) {
    throw new Error('No available Lucky Fish slots');
  }

  const costs = [3, 5, 7];  // Per slot
  const cost = costs[slotIndex];

  if (player.coins < cost) {
    throw new Error(`Not enough coins (need ${cost}, have ${player.coins})`);
  }

  if (player.fish < 1) {
    throw new Error('No Lucky Fish available');
  }

  // Deduct coins and fish
  player.coins -= cost;
  player.fish--;

  // Mark slot as filled
  gameState.luckyFishTrack[slotIndex] = player.id;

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
    pendingFreePagoda: false,
    pendingMove3: false,
    pendingRecruit: 0,
    pendingLuckyFishAction: null,
  };

  gameState.turnCount++;

  // D12: the round must be completed after an end-game trigger, so that every
  // player has taken the same number of turns. Once play would return to the
  // player who triggered the end, the round is complete and the game is over.
  if (gameState.endGameTriggered && !gameState.gameOver &&
      gameState.currentPlayerIndex === gameState.endGameTriggeredBy) {
    gameState.gameOver = true;
    calculateFinalScores(gameState);
  }
}

/**
 * Check end-game conditions
 *
 * A trigger does NOT end the game immediately: it flags the end and records
 * whose turn it was, and endTurn() finishes the game once the round is complete.
 * All three triggers go through this same deferred path.
 */
export function checkEndGame(gameState) {
  // Already over, or already counting down the final round - nothing to do.
  // (Re-triggering would push the end back by another round.)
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

  // Condition 3: All public goal cards completed
  if (!reason && gameState.publicGoalStacks.every(stack => stack.cards.length === 0)) {
    reason = 'goals';
  }

  if (!reason) {
    return;
  }

  gameState.endGameTriggered = true;
  gameState.endGameTriggeredBy = gameState.currentPlayerIndex;
  gameState.gameOverReason = reason;
}

/**
 * Calculate final scores including longest chain bonus and penalties
 * Idempotent: only ever adjusts scores once per game.
 */
export function calculateFinalScores(gameState) {
  if (gameState.finalScoresApplied) {
    return;
  }
  gameState.finalScoresApplied = true;

  // Longest chain bonus (per-player table bonus + 15 VP for the overall longest)
  applyEndGameBonuses(gameState);

  // Crow penalty
  for (const player of gameState.players) {
    if (player.holdsKarasu) {
      player.score -= CROW.endGamePenalty;
    }
  }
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
 * Work out who leads on pieces on an island
 * Ties DO count - every tied player is returned in `leaders`
 * Pieces = workers + bridges touching the island + pagoda floors
 * Returns { maxCount, leaders: [playerId, ...] }
 *
 * Exported so callers outside the engine (notably src/bots/heuristicBot.js,
 * which keeps a divergent worker-only copy) can use the one authoritative
 * definition instead of re-deriving it.
 */
export function getIslandMajority(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  const pieces = {};

  for (const playerId in islandState.workers) {
    pieces[playerId] = (pieces[playerId] || 0) + (islandState.workers[playerId] || 0);
  }

  for (const bridge of getBridgesOnIsland(gameState, islandId)) {
    pieces[bridge.ownerId] = (pieces[bridge.ownerId] || 0) + 1;
  }

  const pagodaFloors = islandState.pagoda.floors;
  for (const floor of pagodaFloors) {
    pieces[floor.playerId] = (pieces[floor.playerId] || 0) + 1;
  }

  let maxCount = 0;
  for (const playerId in pieces) {
    if (pieces[playerId] > maxCount) {
      maxCount = pieces[playerId];
    }
  }

  const leaders = [];
  if (maxCount > 0) {
    for (const playerId in pieces) {
      if (pieces[playerId] === maxCount) {
        leaders.push(parseInt(playerId));
      }
    }
  }

  return { maxCount, leaders };
}

/**
 * The Firefly Bonus for the festival caller
 * 2 VP for every worker of ANY owner standing on an island one bridge away from
 * the festival island. Workers on the festival island itself do NOT count (they
 * already score the island's base rate), and an island reachable only by two or
 * more bridges contributes nothing - only direct neighbours are counted, so the
 * "exactly one bridge" reading is honoured by never walking past depth 1.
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
  const adjacent = getIslandsOneBridgeAway(gameState, festivalIslandId);

  // Count workers on adjacent islands (2 VP per worker, whoever owns them)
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
 * workerCounts: optional { islandId: { playerId: count } } overlay used by move3()
 * so a batch of movements is validated against the counts as they will be, not
 * as they were before the batch started. Defaults to the live island counts.
 */
function validateWorkerPath(gameState, playerId, path, workerCounts = null) {
  // Check that path is connected via bridges
  let tollCost = 0;
  // One entry PER BRIDGE CROSSED, not per owner. This used to be a Set, so a
  // path crossing two bridges owned by the same opponent charged the mover 2
  // coins and paid the owner 1 - a coin vanished from the economy every time.
  // An array also keeps this path free of Sets, like the D4 crowPenaltyPaid fix.
  const tollsOwed = [];

  for (let i = 0; i < path.length - 1; i++) {
    const from = path[i];
    const to = path[i + 1];

    // Find bridge between these islands.
    // NOTE: this takes the FIRST bridge on the connection regardless of owner.
    // buildBridge() allows two bridges on one connection, so a player who owns
    // a parallel bridge there can still be charged a toll for the opponent's.
    // Left as-is deliberately: it is a rules question for the designer, and the
    // Move 3 UI mirrors it so the quoted toll always matches the charged toll.
    let bridgeFound = false;
    for (const bridge of gameState.bridges) {
      const conn = getConnection(gameState, bridge.connectionId);
      if (!conn) continue;
      if ((conn.from === from && conn.to === to) || (conn.from === to && conn.to === from)) {
        bridgeFound = true;
        if (bridge.ownerId !== playerId) {
          tollCost++;
          tollsOwed.push(bridge.ownerId);
        }
        break;
      }
    }

    if (!bridgeFound) {
      return { valid: false, reason: `No bridge between ${from} and ${to}` };
    }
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

function collectWaterBonus(gameState, player, bonus, destinationIslandId = null) {
  /**
   * Award a water bonus to the player
   * destinationIslandId: if provided (during bridge building), new workers are placed on this island
   */
  switch (bonus.type) {
    case '$2':
    case '5VP':
    case '7VP':
      // Coins and VP are collected immediately
      if (bonus.reward === 'coins') {
        player.coins += bonus.amount;
      } else if (bonus.reward === 'vp') {
        player.score += bonus.amount;
      }
      break;

    case 'W':
      // Extra worker - place on destination island if provided, otherwise add to personal supply
      if (destinationIslandId) {
        gameState.islands[destinationIslandId].workers[player.id] = (gameState.islands[destinationIslandId].workers[player.id] || 0) + 1;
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
 * ignore both flags and keep offering spent actions, so every caller had to
 * re-filter; the gate lives here now instead.
 *
 * The pending-action flags documented above createGame() are entitlements to an
 * EXTRA main action of a specific kind, so they re-open exactly that one type
 * after the main action has been spent.
 *
 * Turn state only describes the player currently on turn: a query about anyone
 * else is answered ungated, so callers can still ask "what could this opponent
 * do?" without getting the current player's spent flags applied to them.
 */
function canTakeMainAction(gameState, playerId, actionType) {
  if (playerId !== gameState.currentPlayerIndex) return true;

  const turnState = gameState.turnState || {};
  if (!turnState.mainActionDone) return true;

  if (actionType === MAIN_ACTIONS.MOVE_3 && turnState.pendingMove3) return true;
  if (actionType === MAIN_ACTIONS.BUILD_PAGODA && turnState.pendingFreePagoda) return true;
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

  // Festival actions - for each island with workers and majority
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
    if (playerWorkers > 0) {
      const majority = getIslandMajority(gameState, islandId);
      if (majority.leaders.includes(playerId)) {
        actions.push({
          type: 'festival',
          islandId,
          description: `Hold festival on ${islandId}`,
        });
      }
    }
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

      // Check if bridge already exists
      if (gameState.bridges.some(b => b.connectionId === connection.id)) continue;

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
  // meets, and only while the one side action of the turn is still unspent
  for (let i = 0; canSideAction && i < gameState.publicGoalStacks.length; i++) {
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

  // Move 3 - available if the player has workers to move
  let totalWorkers = 0;
  for (const playersWorkers of Object.values(gameState.islands)) {
    for (const id in playersWorkers.workers) {
      if (parseInt(id) === playerId) {
        totalWorkers += playersWorkers.workers[id] || 0;
      }
    }
  }

  if (canMove3 && totalWorkers > 0) {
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
