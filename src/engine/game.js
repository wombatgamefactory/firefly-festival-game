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
      isStarter: island.isStarter,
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

  // Deal private goals
  const { playerGoals } = dealPrivateGoals(playerCount);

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
    },
    publicGoalStacks,
    crowHolder: null,                 // playerId or null
    crowPenaltyPaid: new Set(),       // Set of playerIds who paid the -4 VP penalty
    sorinSupply: boardConfig.sorinCount,
    luckyFishTrack: [null, null, null],  // spaces filled with playerIds (or null)
    turnCount: 0,
    gameOver: false,
    gameOverReason: null,             // 'sorin' | 'pagoda' | 'goals'
  };

  return gameState;
}

/**
 * Build a bridge on a connection
 * connectionId: the connection to build on
 * workerMovements: optional array of { from, to, workerId } for moving workers across the new bridge
 * cells: optional array of { x, y } cells occupied by the bridge
 */
export function buildBridge(gameState, connectionId, workerMovements = [], cells = []) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const connection = getConnection(gameState, connectionId);

  if (!connection) {
    throw new Error('Invalid connection ID');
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

  // Validate: none of the cells are already occupied by a bridge (different players/same player can share connection, but not cells)
  if (cells && cells.length > 0) {
    for (const cell of cells) {
      for (const existingBridge of gameState.bridges) {
        if (existingBridge.cells) {
          for (const existingCell of existingBridge.cells) {
            if (existingCell.x === cell.x && existingCell.y === cell.y) {
              throw new Error('Cannot build bridge through an occupied cell');
            }
          }
        }
      }
    }
  }

  // Place the bridge with a unique ID (multiple bridges can connect the same islands)
  const bridgeId = `bridge-${player.id}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  gameState.bridges.push({
    id: bridgeId,
    connectionId,
    ownerId: player.id,
    cells: cells,
  });

  // Deduct bridge tokens and coins: 1 token and 1 coin per cell
  const bridgeCost = cells ? cells.length : 0;
  player.bridgeTokensRemaining -= bridgeCost;
  player.coins -= bridgeCost;

  // Collect water bonuses: only if bridge cells are placed exactly on bonus tiles
  if (cells && cells.length > 0) {
    for (const cell of cells) {
      const bonus = getWaterBonus(gameState.board, cell.x, cell.y);
      if (bonus) {
        collectWaterBonus(gameState, player, bonus, connection.to);
      }
    }
  }

  // Move workers across the bridge if specified
  for (const movement of workerMovements) {
    const fromIsland = gameState.islands[connection.from];
    const toIsland = gameState.islands[connection.to];

    if (movement.from === connection.from && movement.to === connection.to) {
      fromIsland.workers[player.id] = (fromIsland.workers[player.id] || 0) - 1;
      toIsland.workers[player.id] = (toIsland.workers[player.id] || 0) + 1;
    } else if (movement.from === connection.to && movement.to === connection.from) {
      toIsland.workers[player.id] = (toIsland.workers[player.id] || 0) - 1;
      fromIsland.workers[player.id] = (fromIsland.workers[player.id] || 0) + 1;
    }
  }

  gameState.turnState.mainActionDone = true;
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

  // Validate: pagoda not yet capped with Sorin
  if (islandState.pagoda.sorinCapped) {
    throw new Error('Pagoda already capped with Sorin');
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

  // Validate: player has worker on island
  const playerWorkers = islandState.workers[player.id] || 0;
  if (playerWorkers === 0) {
    throw new Error('Must have a worker on the island to hold a festival');
  }

  // Validate: player has majority (ties OK)
  const majority = getIslandMajority(gameState, islandId);
  if (majority.ownerId !== player.id) {
    throw new Error('Must have the majority of pieces on the island');
  }

  // === SCORING ===
  const vpScored = {};
  for (let i = 0; i < gameState.players.length; i++) {
    vpScored[i] = 0;
  }

  // All players score for their bridges and pagoda floors on the island
  for (const playerIdx of Object.keys(islandState.workers)) {
    const pidx = parseInt(playerIdx);
    const bridges = gameState.bridges.filter(b => b.ownerId === pidx);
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

  // 1. Place Sorin cap on pagoda
  if (gameState.sorinSupply > 0) {
    islandState.pagoda.sorinCapped = true;
    gameState.sorinSupply--;
  }

  // 2. Replenish fish to 3 for players with workers on the island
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

  gameState.turnState.mainActionDone = true;

  // Check end-game condition
  checkEndGame(gameState);
}

/**
 * Move up to 3 workers
 * movements = [{ workerId, path: [islandId, islandId, ...] }, ...]
 */
export function move3(gameState, movements = []) {
  const player = gameState.players[gameState.currentPlayerIndex];

  if (movements.length > 3) {
    throw new Error('Can only move up to 3 workers');
  }

  for (const movement of movements) {
    const path = movement.path;
    if (!path || path.length < 2) {
      throw new Error('Invalid movement path');
    }

    const fromIsland = path[0];
    const toIsland = path[path.length - 1];

    // Validate: player has worker on starting island
    const fromCount = gameState.islands[fromIsland].workers[player.id] || 0;
    if (fromCount === 0) {
      throw new Error(`No worker on starting island ${fromIsland}`);
    }

    // Validate: path is connected via player's network or opponent's (with toll cost)
    const isValidPath = validateWorkerPath(gameState, player.id, path);
    if (!isValidPath.valid) {
      throw new Error(`Invalid path: ${isValidPath.reason}`);
    }

    // Deduct toll costs
    player.coins -= isValidPath.tollCost;

    // Move the worker
    gameState.islands[fromIsland].workers[player.id]--;
    gameState.islands[toIsland].workers[player.id] = (gameState.islands[toIsland].workers[player.id] || 0) + 1;

    // Pay tolls to bridge owners
    for (const owner of isValidPath.tollsOwed) {
      const ownerIdx = owner;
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
  player.score += card.vp;

  // Apply reward tile
  if (stack.rewardTile === 'move3') {
    // Bonus move action - handled in UI
  } else if (stack.rewardTile === 'recruit2') {
    // Recruit 2 workers - handled in UI
  } else if (stack.rewardTile === 'coins3') {
    player.coins += 3;
  } else if (stack.rewardTile === 'pagoda1') {
    if (player.pagodaFloorsRemaining > 0) {
      player.pagodaFloorsRemaining++;
    }
  }

  // Move card to completed
  stack.completed.push(card);
  stack.cards.shift();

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
  player.score += goal.vp;

  if (rewardChoice === 'coins') {
    player.coins += 2;
  } else if (rewardChoice === 'worker') {
    player.workersInPersonalSupply++;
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
  const isFirstTime = !gameState.crowPenaltyPaid.has(player.id) && gameState.crowHolder !== player.id;

  if (isFirstTime) {
    player.score -= CROW.firstTimePenalty;  // -4 VP
    gameState.crowPenaltyPaid.add(player.id);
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
    player.workersInPersonalSupply += 2;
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

  // Validate extra action type
  if (![MAIN_ACTIONS.BUILD_BRIDGE, MAIN_ACTIONS.BUILD_PAGODA, MAIN_ACTIONS.HOLD_FESTIVAL].includes(extraMainAction)) {
    throw new Error('Invalid extra action (cannot use Move 3 or Complete Goal as Lucky Fish action)');
  }

  // Caller must then perform the extra action immediately
  // This is handled in the UI layer

  gameState.turnState.sideActionDone = true;
}

/**
 * End the current player's turn
 */
export function endTurn(gameState) {
  // Move to next player
  gameState.currentPlayerIndex = (gameState.currentPlayerIndex + 1) % gameState.players.length;

  // Reset turn state for new player
  gameState.turnState = {
    mainActionDone: false,
    sideActionDone: false,
    selectedAction: null,
    pendingBridgeSelection: null,
  };

  gameState.turnCount++;
}

/**
 * Check end-game conditions
 */
export function checkEndGame(gameState) {
  // Condition 1: Sorin supply exhausted
  if (gameState.sorinSupply === 0) {
    gameState.gameOver = true;
    gameState.gameOverReason = 'sorin';
    calculateFinalScores(gameState);
    return;
  }

  // Condition 2: A player placed their last pagoda floor
  for (const player of gameState.players) {
    if (player.pagodaFloorsRemaining === 0) {
      gameState.gameOver = true;
      gameState.gameOverReason = 'pagoda';
      calculateFinalScores(gameState);
      return;
    }
  }

  // Condition 3: All public goal cards completed
  const allGoalsCompleted = gameState.publicGoalStacks.every(stack => stack.cards.length === 0);
  if (allGoalsCompleted) {
    gameState.gameOver = true;
    gameState.gameOverReason = 'goals';
    calculateFinalScores(gameState);
    return;
  }
}

/**
 * Calculate final scores including longest chain bonus and penalties
 */
export function calculateFinalScores(gameState) {
  // Import from scoring module (not shown here - separate file)
  for (const player of gameState.players) {
    // Longest chain bonus - calculated in scoring.js
    // Crow penalty
    if (player.holdsKarasu) {
      player.score -= CROW.endGamePenalty;
    }
  }
}

/**
 * HELPER FUNCTIONS
 */

function wouldBridgeCross(gameState, connection) {
  // Simplified: check if any existing bridge connects islands that would intersect
  // In a real implementation, use geometric intersection or Hashiwokakero rules
  return false;
}

function getIslandMajority(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  const pieces = {};

  for (const playerId in islandState.workers) {
    pieces[playerId] = (pieces[playerId] || 0) + (islandState.workers[playerId] || 0);
  }

  for (const bridge of gameState.bridges) {
    const from = bridge.connectionId.split('-')[0];
    const to = bridge.connectionId.split('-')[1];
    if (from === islandId || to === islandId) {
      pieces[bridge.ownerId] = (pieces[bridge.ownerId] || 0) + 1;
    }
  }

  const pagodaFloors = gameState.islands[islandId].pagoda.floors;
  for (const floor of pagodaFloors) {
    pieces[floor.playerId] = (pieces[floor.playerId] || 0) + 1;
  }

  let maxCount = 0;
  let majorityOwner = null;
  for (const playerId in pieces) {
    if (pieces[playerId] > maxCount) {
      maxCount = pieces[playerId];
      majorityOwner = parseInt(playerId);
    }
  }

  return { ownerId: majorityOwner, count: maxCount };
}

function calculateFireflyBonus(gameState, festivalIslandId, festivalCallerId) {
  let bonusVP = 0;
  const adjacent = new Set();

  // Find all islands directly connected to the festival island via exactly 1 bridge
  for (const bridge of gameState.bridges) {
    if (bridge.connectionId.includes(festivalIslandId)) {
      const conn = getConnection(gameState.board, bridge.connectionId);
      const otherIsland = conn.from === festivalIslandId ? conn.to : conn.from;
      adjacent.add(otherIsland);
    }
  }

  // Count workers on adjacent islands (2 VP per worker)
  for (const islandId of adjacent) {
    const islandState = gameState.islands[islandId];
    for (const playerId in islandState.workers) {
      const count = islandState.workers[playerId] || 0;
      bonusVP += count * FESTIVAL.fireflyBonusPerWorker;
    }
  }

  return bonusVP;
}

function validateWorkerPath(gameState, playerId, path) {
  // Check that path is connected via bridges
  let tollCost = 0;
  const tollsOwed = new Set();

  for (let i = 0; i < path.length - 1; i++) {
    const from = path[i];
    const to = path[i + 1];

    // Find bridge between these islands
    let bridgeFound = false;
    for (const bridge of gameState.bridges) {
      const conn = getConnection(gameState.board, bridge.connectionId);
      if ((conn.from === from && conn.to === to) || (conn.from === to && conn.to === from)) {
        bridgeFound = true;
        if (bridge.ownerId !== playerId) {
          tollCost++;
          tollsOwed.add(bridge.ownerId);
        }
        break;
      }
    }

    if (!bridgeFound) {
      return { valid: false, reason: `No bridge between ${from} and ${to}` };
    }
  }

  // Check worker cap on destination island
  const destIsland = getIsland(gameState.board, path[path.length - 1]);
  const destWorkerCount = (gameState.islands[path[path.length - 1]].workers[playerId] || 0) + 1;
  if (destWorkerCount > destIsland.workerCap) {
    return { valid: false, reason: 'Destination island worker cap exceeded' };
  }

  return { valid: true, tollCost, tollsOwed };
}

function findWaterBonusesOnConnection(gameState, fromIsland, toIsland) {
  /**
   * Find water bonuses that lie on the connection between two islands
   * Returns array of {x, y} coordinates to check for bonuses
   */
  const bonusCoords = [];

  // Check positions between the two islands
  // This is a simplified approach: check cells between the island grid positions
  const fromX = fromIsland.x;
  const fromY = fromIsland.y;
  const toX = toIsland.x;
  const toY = toIsland.y;

  // For horizontal connections
  if (fromY === toY) {
    const minX = Math.min(fromX, toX);
    const maxX = Math.max(fromX, toX);
    for (let x = minX + 1; x < maxX; x++) {
      bonusCoords.push({ x, y: fromY });
      bonusCoords.push({ x, y: fromY + 1 });
      bonusCoords.push({ x, y: fromY + 2 });
    }
  }
  // For vertical connections
  else if (fromX === toX) {
    const minY = Math.min(fromY, toY);
    const maxY = Math.max(fromY, toY);
    for (let y = minY + 1; y < maxY; y++) {
      bonusCoords.push({ x: fromX, y });
      bonusCoords.push({ x: fromX + 1, y });
      bonusCoords.push({ x: fromX + 2, y });
    }
  }

  return bonusCoords;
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
      // Private goal card - draw from deck
      // For now, just mark that a goal was earned
      // In full implementation, would need to track used goals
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
 * Get all valid actions for a player on their turn
 * Returns array of action objects the player can take
 */
export function getValidActions(gameState, playerId) {
  const actions = [];
  const player = gameState.players[playerId];

  if (!player) {
    return actions;
  }

  // Festival actions - for each island with workers and majority
  for (const islandId in gameState.islands) {
    const island = getIsland(gameState.board, islandId);
    const islandState = gameState.islands[islandId];

    if (!island || island.isStarter) continue;

    const playerWorkers = islandState.workers[playerId] || 0;
    if (playerWorkers > 0) {
      const majority = getIslandMajority(gameState, islandId);
      if (majority.ownerId === playerId) {
        actions.push({
          type: 'festival',
          islandId,
          description: `Hold festival on ${islandId}`,
        });
      }
    }
  }

  // Bridge actions - for each valid connection where player has worker
  if (gameState.board.connections) {
    for (const connection of gameState.board.connections) {
      const fromWorkers = gameState.islands[connection.from]?.workers[playerId] || 0;
      const toWorkers = gameState.islands[connection.to]?.workers[playerId] || 0;

      if (fromWorkers > 0 || toWorkers > 0) {
        // Check if bridge already exists
        if (!gameState.bridges.some(b => b.connectionId === connection.id)) {
          // Check if would cross
          if (!wouldBridgeCross(gameState, connection)) {
            if (player.bridgeTokensRemaining > 0) {
              actions.push({
                type: 'bridge',
                connectionId: connection.id,
                description: `Build bridge ${connection.id}`,
              });
            }
          }
        }
      }
    }
  }

  // Pagoda actions - for each island with worker and space
  for (const islandId in gameState.islands) {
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

  // Public goal completion - check top card conditions
  for (let i = 0; i < gameState.publicGoalStacks.length; i++) {
    const stack = gameState.publicGoalStacks[i];
    if (stack.cards.length > 0) {
      // Simplified: assume goal can be completed
      // In full implementation, would check specific goal conditions
      actions.push({
        type: 'completePublicGoal',
        stackIndex: i,
        description: `Complete public goal from ${stack.type}`,
      });
    }
  }

  // Private goal completion - check which goals are achievable
  for (let i = 0; i < player.privateGoals.length; i++) {
    const goal = player.privateGoals[i];
    if (!player.privateGoalsCompleted.includes(i)) {
      // Simplified: assume goal can be completed
      // In full implementation, would check specific goal conditions
      actions.push({
        type: 'completePrivateGoal',
        goalIndex: i,
        description: `Complete private goal`,
      });
    }
  }

  // Move 3 - always available if player has workers to move
  let totalWorkers = 0;
  for (const playersWorkers of Object.values(gameState.islands)) {
    for (const id in playersWorkers.workers) {
      if (parseInt(id) === playerId) {
        totalWorkers += playersWorkers.workers[id] || 0;
      }
    }
  }

  if (totalWorkers > 0) {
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
