/**
 * Main game orchestration - handles game flow, player input, and AI turns
 */

import { createGame, endTurn, checkEndGame, buildBridge, buildPagoda, holdFestival, move3, completePublicGoal, completePrivateGoal } from '../engine/game.js';
import { renderSetupScreen } from './setup.js';
import { renderGameScreen, updateGameDisplay, renderEndScreen } from './board-render.js';
import { decideAction as getRandomAction } from '../bots/randomBot.js';
import { decideAction as getHeuristicAction } from '../bots/heuristicBot.js';

let gameState = null;
let undoStack = [];
let isProcessing = false;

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
      buildBridge(gameState, action.connectionId, action.workerMovements || []);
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

function onPlayerAction(action) {
  if (isProcessing || gameState.gameOver) {
    return;
  }

  isProcessing = true;

  try {
    // Save undo snapshot
    pushUndoSnapshot();

    if (action.endTurn) {
      // Player explicitly ended turn
      endTurn(gameState);
      checkEndGame(gameState);

      if (gameState.gameOver) {
        showEndScreen();
      } else {
        updateGameDisplay(gameState);
        // Continue AI loop if needed
        autoPlayGame();
      }
    } else {
      // Execute player action
      executeAction(gameState, action);
      updateGameDisplay(gameState);
    }
  } catch (e) {
    alert(e.message);
    undoStack.pop(); // Remove snapshot since action failed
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

// Start the game
main();
