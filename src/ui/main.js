/**
 * Main game orchestration - handles game flow, player input, and AI turns
 */

import { createGame, endTurn, checkEndGame, buildBridge, buildPagoda, holdFestival, move3, completePublicGoal, completePrivateGoal } from '../engine/game.js';
import { renderSetupScreen } from './setup.js';
import { renderGameScreen, updateGameDisplay, renderEndScreen, setActionModeInfo, getActionModeInfo } from './board-render.js';
import { decideAction as getRandomAction } from '../bots/randomBot.js';
import { decideAction as getHeuristicAction } from '../bots/heuristicBot.js';

let gameState = null;
let undoStack = [];
let isProcessing = false;
let currentActionMode = null;
let actionModeData = {};

async function main() {
  const app = document.getElementById('app');

  // Show setup screen
  renderSetupScreen(app, onGameStart);
}

function onGameStart(playerConfigs) {
  // Create game
  gameState = createGame(playerConfigs);

  // Render game screen
  const app = document.getElementById('app');
  renderGameScreen(app, gameState, onPlayerAction, onUndo);

  updateGameDisplay(gameState, app);

  // Start AI loop if needed
  autoPlayGame();
}

async function autoPlayGame() {
  while (!gameState.gameOver && !isProcessing) {
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];

    // If current player is human, wait for input
    if (currentPlayer.isHuman) {
      break;
    }

    isProcessing = true;
    // Visual pause for AI moves
    await new Promise(r => setTimeout(r, 800));

    // Select bot based on difficulty
    let decideAction;
    if (currentPlayer.aiDifficulty === 'easy' || currentPlayer.aiDifficulty === 'spectator') {
      decideAction = getRandomAction;
    } else {
      decideAction = getHeuristicAction;
    }

    // Get AI decision
    const decision = await decideAction(gameState, currentPlayer.id);

    // Apply decision
    if (decision && !decision.endTurn) {
      try {
        executeAction(gameState, decision);
        updateGameDisplay(gameState);
      } catch (e) {
        console.error('AI action failed:', e.message);
      }
    } else {
      // End turn
      endTurn(gameState);
      checkEndGame(gameState);
      updateGameDisplay(gameState);

      if (gameState.gameOver) {
        showEndScreen();
      }
    }

    isProcessing = false;
  }
}

function executeAction(gameState, action) {
  switch (action.type) {
    case 'bridge':
      buildBridge(gameState, action.connectionId, action.workerMovements || [], action.cells || []);
      break;

    case 'pagoda':
      buildPagoda(gameState, action.islandId);
      break;

    case 'festival':
      holdFestival(gameState, action.islandId);
      break;

    case 'move3':
      if (action.movements) {
        move3(gameState, action.movements);
      }
      break;

    case 'completePublicGoal':
      completePublicGoal(gameState, action.stackIndex);
      break;

    case 'completePrivateGoal':
      completePrivateGoal(gameState, action.goalIndex, action.reward || 'coins');
      break;

    default:
      throw new Error(`Unknown action type: ${action.type}`);
  }
}

function onPlayerAction(actionOrType) {
  if (isProcessing || gameState.gameOver) {
    return;
  }

  // Handle both string action type and full action object
  let action = typeof actionOrType === 'string'
    ? { type: actionOrType }
    : actionOrType;

  // Handle action mode selections (e.g., selecting an island for pagoda building)
  if (currentActionMode && action.type === 'selectIsland') {
    // Bridge mode needs special three-step handling
    if (currentActionMode === 'bridge') {
      if (!actionModeData.fromIslandId) {
        // First click: select source island
        actionModeData.fromIslandId = action.islandId;
        actionModeData.phase = 'selectStartingLocation';
        storeActionModeData();
        setActionModeInfo('bridge', `Selected ${action.islandId}. Click a starting location on the edge.`);
        updateGameDisplay(gameState);
        return;
      }
    }
  }

  // Handle starting location selection for bridge
  if (currentActionMode === 'bridge' && action.type === 'selectStartingLocation') {
    const { fromIslandId, phase } = actionModeData;
    if (phase === 'selectStartingLocation' && fromIslandId) {
      const startingLocation = action.startingLocation;
      const connectionId = findConnectionIdFromStartingLocation(gameState, fromIslandId, startingLocation);

      if (!connectionId) {
        alert('Cannot build a bridge from this location');
        return;
      }

      actionModeData.selectedConnectionId = connectionId;
      actionModeData.startingLocation = startingLocation;
      completeActionMode();
      return;
    }

    // Other modes: single island selection
    actionModeData.selectedIslandId = action.islandId;
    completeActionMode();
    return;
  }

  // If no current mode, set up the action mode
  if (!currentActionMode) {
    currentActionMode = action.type;
    actionModeData = {};

    switch (action.type) {
      case 'pagoda':
        setActionModeInfo('pagoda', 'Click an island to build a pagoda');
        updateGameDisplay(gameState);
        return;

      case 'festival':
        setActionModeInfo('festival', 'Click an island to hold a festival');
        updateGameDisplay(gameState);
        return;

      case 'bridge':
        actionModeData = {};
        setActionModeInfo('bridge', 'Click an island to place a bridge from');
        storeActionModeData();
        updateGameDisplay(gameState);
        return;

      case 'move3':
      case 'privateGoal':
      case 'publicGoal':
      case 'crow':
      case 'fish':
        // For now, just cancel action mode for unimplemented actions
        currentActionMode = null;
        alert('This action is not yet implemented');
        return;

      default:
        currentActionMode = null;
        return;
    }
  }
}

function completeActionMode() {
  if (!currentActionMode) return;

  isProcessing = true;

  try {
    // Save undo snapshot
    pushUndoSnapshot();

    let action = { type: currentActionMode };

    // Build action object based on mode and data
    switch (currentActionMode) {
      case 'pagoda':
        action.islandId = actionModeData.selectedIslandId;
        break;

      case 'festival':
        action.islandId = actionModeData.selectedIslandId;
        break;

      case 'bridge':
        action.connectionId = actionModeData.selectedConnectionId;
        action.workerMovements = actionModeData.workerMovements || [];

        // Calculate bridge cells for rendering
        const sourceIsland = gameState.board.islands.find(i => i.id === actionModeData.fromIslandId);
        const startingLocation = actionModeData.startingLocation;
        action.cells = calculateBridgeCells(gameState, actionModeData.fromIslandId, startingLocation);
        break;

      default:
        throw new Error(`Unknown action mode: ${currentActionMode}`);
    }

    // Execute action
    executeAction(gameState, action);

    // Clear action mode BEFORE re-rendering so UI reflects cleared state
    setActionModeInfo(null);
    currentActionMode = null;
    actionModeData = {};

    updateGameDisplay(gameState);
  } catch (e) {
    alert(e.message);
    undoStack.pop();

    // Clear action mode even on error
    setActionModeInfo(null);
    currentActionMode = null;
    actionModeData = {};

    updateGameDisplay(gameState);
  } finally {
    isProcessing = false;
  }
}

function onUndo() {
  if (undoStack.length === 0) {
    return;
  }

  gameState = undoStack.pop();
  updateGameDisplay(gameState);
}

function pushUndoSnapshot() {
  undoStack.push(JSON.parse(JSON.stringify(gameState)));
}

function showEndScreen() {
  const app = document.getElementById('app');
  renderEndScreen(app, gameState, onGameRestart);
}

function onGameRestart() {
  // Clear state and show setup screen
  gameState = null;
  undoStack = [];
  const app = document.getElementById('app');
  renderSetupScreen(app, onGameStart);
}

function storeActionModeData() {
  const modeInfo = document.getElementById('actionModeInfo');
  if (modeInfo) {
    modeInfo.dataset.actionModeData = JSON.stringify(actionModeData);
  }
}

function getStartingLocations(island) {
  // Return 12 possible starting locations around a 3x3 island
  // Each side has 3 locations (at x offsets 0, 1, 2)
  const { x, y } = island;
  return [
    // Top side (y - 1)
    { x: x, y: y - 1, side: 'top', offset: 0 },
    { x: x + 1, y: y - 1, side: 'top', offset: 1 },
    { x: x + 2, y: y - 1, side: 'top', offset: 2 },
    // Right side (x + 3)
    { x: x + 3, y: y, side: 'right', offset: 0 },
    { x: x + 3, y: y + 1, side: 'right', offset: 1 },
    { x: x + 3, y: y + 2, side: 'right', offset: 2 },
    // Bottom side (y + 3)
    { x: x + 2, y: y + 3, side: 'bottom', offset: 0 },
    { x: x + 1, y: y + 3, side: 'bottom', offset: 1 },
    { x: x, y: y + 3, side: 'bottom', offset: 2 },
    // Left side (x - 1)
    { x: x - 1, y: y + 2, side: 'left', offset: 0 },
    { x: x - 1, y: y + 1, side: 'left', offset: 1 },
    { x: x - 1, y: y, side: 'left', offset: 2 },
  ];
}

function findDestinationIslandFromStartingLocation(gameState, sourceIslandId, startingLocation) {
  // Trace a line from starting location until hitting another island
  const sourceIsland = gameState.board.islands.find(i => i.id === sourceIslandId);
  const { x, y, side } = startingLocation;

  // Direction vectors for each side
  const directions = {
    top: { dx: 0, dy: -1 },
    bottom: { dx: 0, dy: 1 },
    left: { dx: -1, dy: 0 },
    right: { dx: 1, dy: 0 },
  };

  const { dx, dy } = directions[side];
  let currentX = x;
  let currentY = y;

  // Trace until we hit an island
  const visited = new Set();
  while (true) {
    currentX += dx;
    currentY += dy;

    const key = `${currentX},${currentY}`;
    if (visited.has(key)) break; // Avoid infinite loops
    visited.add(key);

    // Check if we've reached another island
    for (const island of gameState.board.islands) {
      const { x: ix, y: iy } = island;
      if (currentX >= ix && currentX < ix + 3 && currentY >= iy && currentY < iy + 3) {
        if (island.id !== sourceIslandId) {
          return island.id; // Found destination island
        }
      }
    }

    // Stop if we're way out of bounds
    if (Math.abs(currentX) > 50 || Math.abs(currentY) > 50) break;
  }

  return null; // No destination island found
}

function findConnectionIdFromStartingLocation(gameState, sourceIslandId, startingLocation) {
  // Find the connection ID that would be created from this starting location
  const destIslandId = findDestinationIslandFromStartingLocation(gameState, sourceIslandId, startingLocation);
  if (!destIslandId) return null;

  // Find the connection between source and destination
  return gameState.board.connections.find(
    c => (c.from === sourceIslandId && c.to === destIslandId) ||
         (c.from === destIslandId && c.to === sourceIslandId)
  )?.id;
}

function calculateBridgeCells(gameState, sourceIslandId, startingLocation) {
  // Calculate which water cells the bridge occupies
  const sourceIsland = gameState.board.islands.find(i => i.id === sourceIslandId);
  const { x, y, side } = startingLocation;

  // Direction vectors
  const directions = {
    top: { dx: 0, dy: -1 },
    bottom: { dx: 0, dy: 1 },
    left: { dx: -1, dy: 0 },
    right: { dx: 1, dy: 0 },
  };

  const { dx, dy } = directions[side];
  const cells = [];
  let currentX = x;
  let currentY = y;

  // Include the starting location cell itself
  cells.push({ x: currentX, y: currentY });

  // Trace path until we hit another island
  const visited = new Set();
  visited.add(`${currentX},${currentY}`);

  while (true) {
    currentX += dx;
    currentY += dy;

    const key = `${currentX},${currentY}`;
    if (visited.has(key)) break;
    visited.add(key);

    // Check if we've reached another island
    let hitIsland = false;
    for (const island of gameState.board.islands) {
      const { x: ix, y: iy } = island;
      if (currentX >= ix && currentX < ix + 3 && currentY >= iy && currentY < iy + 3) {
        hitIsland = true;
        break;
      }
    }

    if (hitIsland) break; // Stop before entering the destination island

    // Add this cell to bridge path
    cells.push({ x: currentX, y: currentY });

    // Safety check
    if (Math.abs(currentX) > 50 || Math.abs(currentY) > 50) break;
  }

  return cells;
}

function findConnectionBetween(gameState, islandIdA, islandIdB) {
  return gameState.board.connections.find(
    c => (c.from === islandIdA && c.to === islandIdB) ||
         (c.from === islandIdB && c.to === islandIdA)
  )?.id;
}

// Start the game
main();
