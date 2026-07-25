/**
 * Main game orchestration - handles game flow, player input, and AI turns
 */

import {
  createGame,
  endTurn,
  checkEndGame,
  buildBridge,
  buildPagoda,
  holdFestival,
  move3,
  completePublicGoal,
  completePrivateGoal,
  takeCrowGoal,
  spendCoinsReturnCrow,
  spendLuckyFish,
} from '../engine/game.js';
import { ISLAND_SIZES, CROW } from '../engine/rules.js';
import { renderSetupScreen } from './setup.js';
import {
  renderGameScreen,
  updateGameDisplay,
  renderEndScreen,
  setActionModeInfo,
  getActionModeInfo,
  pendingEntitlementFor,
  describeEntitlement,
} from './board-render.js';
import { decideAction as getRandomAction } from '../bots/randomBot.js';
import { decideAction as getHeuristicAction } from '../bots/heuristicBot.js';

let gameState = null;
let undoStack = [];
let isProcessing = false;
let currentActionMode = null;
let actionModeData = {};
let bridgeMovementMode = null;
let move3Mode = null;
let recruitMode = null;

// Move 3 lets a player move at most three workers per action
const MOVE3_MAX = 3;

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

  // End Turn — always available, cancels any active action mode first
  if (action.type === 'endTurn') {
    if (!gameState.players[gameState.currentPlayerIndex].isHuman) {
      return; // Not your turn to end
    }
    if (!gameState.turnState || !gameState.turnState.mainActionDone) {
      if (!confirm('You have not taken your main action. End turn anyway?')) {
        return;
      }
    }
    finishTurn();
    return;
  }

  // ---- Goal Zone / side-action panel buttons -----------------------------
  // Each of these arrives from a panel button rather than from an island click,
  // so they are handled before the action-mode machinery below.

  // "Spend 12 coins to return the Crow" is available at ANY point on your turn,
  // in or out of an action mode, and is not a side action.
  if (action.type === 'crowReturn') {
    handleCrowReturn();
    return;
  }

  if (action.type === 'cancelMode') {
    cancelSimpleMode();
    return;
  }

  if (action.type === 'claimPublicGoal') {
    handleClaimPublicGoal(action.stackIndex);
    return;
  }

  if (action.type === 'claimPrivateGoal') {
    handleClaimPrivateGoal(action.goalIndex, action.reward);
    return;
  }

  if (action.type === 'crowTake') {
    handleCrowTake(action.bonus);
    return;
  }

  if (action.type === 'fishChoose') {
    handleFishChoose(action.extraAction);
    return;
  }

  // Recruit mode (shared by Crow, Private Goal and the `recruit2` reward tile).
  // Checked before the generic action-mode handling below because a recruit
  // click places a worker rather than completing an action.
  if (recruitMode) {
    if (action.type === 'selectIsland') {
      handleRecruitClick(action.islandId);
      return;
    }
    if (action.type === 'recruitSkip') {
      finishRecruitMode();
      return;
    }
  }

  // Move 3 mode — multi-step: pick a worker, pick a destination, up to 3 times,
  // then confirm. Nothing is applied to gameState until confirm.
  if (currentActionMode === 'move3' && move3Mode) {
    if (action.type === 'selectIsland') {
      handleMove3IslandClick(action.islandId);
      return;
    }
    if (action.type === 'move3Confirm') {
      confirmMove3();
      return;
    }
    if (action.type === 'move3UndoLast') {
      move3Mode.movements.pop();
      move3Mode.sourceIslandId = null;
      refreshMove3Mode();
      return;
    }
    if (action.type === 'move3Cancel') {
      cancelMove3();
      return;
    }
  }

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
    } else if (currentActionMode === 'pagoda' || currentActionMode === 'festival') {
      // Single island selection. The side-action modes (publicGoal, privateGoal,
      // crow, fish) are driven from their panel, so an island click means
      // nothing there and must not fall through to completeActionMode().
      actionModeData.selectedIslandId = action.islandId;
      completeActionMode();
      return;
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

  // Handle bridge movement adjustments (arrow buttons)
  if (action.type === 'bridgeMovementAdjust') {
    if (!bridgeMovementMode) {
      console.warn('[main.js] bridgeMovementAdjust but no bridgeMovementMode active');
      return;
    }

    const direction = action.direction;
    const delta = action.delta || 1;
    const fromIsland = gameState.islands[bridgeMovementMode.fromIslandId];
    const toIsland = gameState.islands[bridgeMovementMode.toIslandId];
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    const baseFromWorkers = fromIsland?.workers?.[currentPlayer.id] || 0;
    const baseToWorkers = toIsland?.workers?.[currentPlayer.id] || 0;

    if (direction === 'fromTo') {
      // Moving from left to right (reducing FROM, increasing TO)
      // Current FROM count = baseFromWorkers - fromToCount + toFromCount
      const currentFromWorkers = baseFromWorkers - bridgeMovementMode.fromToCount + bridgeMovementMode.toFromCount;
      if (currentFromWorkers > 0) {
        bridgeMovementMode.fromToCount += delta;
        storeBridgeMovementData();
        updateGameDisplay(gameState);
      }
    } else if (direction === 'toFrom') {
      // Moving from right to left (reducing TO, increasing FROM)
      // Current TO count = baseToWorkers + fromToCount - toFromCount
      const currentToWorkers = baseToWorkers + bridgeMovementMode.fromToCount - bridgeMovementMode.toFromCount;
      if (currentToWorkers > 0) {
        bridgeMovementMode.toFromCount += delta;
        storeBridgeMovementData();
        updateGameDisplay(gameState);
      }
    }
    return;
  }

  // Handle bridge movement confirmation
  if (action.type === 'bridgeMovementConfirm') {
    if (!bridgeMovementMode) {
      console.warn('[main.js] bridgeMovementConfirm but no bridgeMovementMode active');
      return;
    }

    // Create worker movements array
    const workerMovements = [];
    const connection = gameState.board.connections.find(c => c.id === bridgeMovementMode.connectionId);

    if (connection) {
      // fromToCount: moving workers from 'from' island to 'to' island
      for (let i = 0; i < bridgeMovementMode.fromToCount; i++) {
        workerMovements.push({
          from: connection.from,
          to: connection.to
        });
      }

      // toFromCount: moving workers from 'to' island back to 'from' island
      for (let i = 0; i < bridgeMovementMode.toFromCount; i++) {
        workerMovements.push({
          from: connection.to,
          to: connection.from
        });
      }
    }

    // Apply the worker movements to the gameState
    const player = gameState.players[gameState.currentPlayerIndex];
    const fromIsland = gameState.islands[connection.from];
    const toIsland = gameState.islands[connection.to];

    // Move workers from 'from' to 'to'
    for (let i = 0; i < bridgeMovementMode.fromToCount; i++) {
      fromIsland.workers[player.id] = (fromIsland.workers[player.id] || 0) - 1;
      toIsland.workers[player.id] = (toIsland.workers[player.id] || 0) + 1;
    }

    // Move workers from 'to' to 'from'
    for (let i = 0; i < bridgeMovementMode.toFromCount; i++) {
      toIsland.workers[player.id] = (toIsland.workers[player.id] || 0) - 1;
      fromIsland.workers[player.id] = (fromIsland.workers[player.id] || 0) + 1;
    }

    // A bridge built on a Lucky Fish is an EXTRA action: the player still has
    // their own main action, so the turn must carry on. A normal bridge ends
    // the turn here, as it always has.
    if (bridgeMovementMode.bonus) {
      bridgeMovementMode = null;
      currentActionMode = null;
      actionModeData = {};
      setActionModeInfo(null);
      updateGameDisplay(gameState);
      return;
    }

    // End bridge action
    finishTurn();
    return;
  }

  // The four panel-driven side modes commit nothing until a panel button is
  // pressed, so clicking a different action button just switches to it rather
  // than appearing to do nothing. (Bridge / pagoda / festival / move3 are left
  // alone: they may already hold a partial selection.)
  const PANEL_MODES = ['publicGoal', 'privateGoal', 'crow', 'fish'];
  const ACTION_BUTTONS = ['bridge', 'pagoda', 'move3', 'festival', ...PANEL_MODES];
  if (currentActionMode
      && PANEL_MODES.includes(currentActionMode)
      && action.type !== currentActionMode
      && ACTION_BUTTONS.includes(action.type)) {
    currentActionMode = null;
    actionModeData = {};
    setActionModeInfo(null);
  }

  // If no current mode, set up the action mode
  if (!currentActionMode) {
    switch (action.type) {
      case 'pagoda':
      case 'festival':
      case 'bridge':
      case 'move3':
        enterMainActionMode(action.type);
        return;

      // Side actions. Each opens a panel above the board; nothing is committed
      // until a button in that panel is pressed.
      case 'publicGoal':
      case 'privateGoal':
      case 'crow':
      case 'fish':
        enterSideActionMode(action.type);
        return;

      default:
        return;
    }
  }
}

// ---------------------------------------------------------------------------
// Action-mode entry
// ---------------------------------------------------------------------------

/**
 * Enter a main-action mode, honouring any pending entitlement.
 *
 * `actionModeData.bonusFlag` is the name of the turnState flag that paid for
 * this action (Lucky Fish, free pagoda floor, bonus Move 3). When it is set the
 * action is EXTRA: completeActionMode() restores `mainActionDone` afterwards and
 * clears the flag, so the player still has their own main action to spend.
 */
function enterMainActionMode(actionType) {
  const bonusFlag = pendingEntitlementFor(gameState.turnState, actionType);
  const banner = describeEntitlement(bonusFlag);
  const prefix = banner ? `${banner} — ` : '';

  currentActionMode = actionType;
  actionModeData = { bonusFlag };

  switch (actionType) {
    case 'pagoda':
      setActionModeInfo('pagoda', `${prefix}Click an island to build a pagoda`);
      break;

    case 'festival':
      setActionModeInfo('festival', `${prefix}Click an island to hold a festival`);
      break;

    case 'bridge':
      setActionModeInfo('bridge', `${prefix}Click an island to place a bridge from`);
      break;

    case 'move3':
      // Move 3 owns its own multi-step mode object
      startMove3Mode(bonusFlag);
      return;

    default:
      currentActionMode = null;
      actionModeData = {};
      return;
  }

  storeActionModeData();
  updateGameDisplay(gameState);
}

/** Open one of the four side-action panels (Public / Private goal, Crow, Fish). */
function enterSideActionMode(actionType) {
  currentActionMode = actionType;
  actionModeData = {};

  const messages = {
    publicGoal: 'Pick a public goal stack whose condition you meet — met stacks are highlighted in the Goal Zone.',
    privateGoal: 'Pick a private goal, then choose its reward.',
    crow: 'Read the cost, then choose your Crow bonus.',
    fish: 'Pay the next Lucky Fish slot, then take an extra Bridge / Pagoda / Festival action.',
  };

  setActionModeInfo(actionType, messages[actionType]);
  updateGameDisplay(gameState);
}

/**
 * Leave a side-action mode without committing anything. Safe for every mode
 * that has no partially-applied state (Move 3 and recruit have their own exits).
 */
function cancelSimpleMode() {
  currentActionMode = null;
  actionModeData = {};
  setActionModeInfo(null);
  updateGameDisplay(gameState);
}

/** Clear the flag on turnState that paid for an extra action, once it is spent. */
function clearEntitlement(flag) {
  if (!flag || !gameState.turnState) return;
  if (flag === 'pendingLuckyFishAction') {
    gameState.turnState.pendingLuckyFishAction = null;
  } else if (flag === 'pendingRecruit') {
    gameState.turnState.pendingRecruit = 0;
  } else {
    gameState.turnState[flag] = false;
  }
}

// ---------------------------------------------------------------------------
// Side action: Complete a Public Goal
// ---------------------------------------------------------------------------

/**
 * Claim the top card of a public goal stack, then honour its reward tile.
 *
 * The engine enforces the condition (it throws "Goal not met: ..."), applies the
 * VP and the `coins3` tile, and records the three rewards it cannot resolve on
 * its own as pending flags. This is a SIDE action: the main action is untouched
 * and the turn does not end.
 */
function handleClaimPublicGoal(stackIndex) {
  if (typeof stackIndex !== 'number' || !gameState.publicGoalStacks[stackIndex]) return;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    completePublicGoal(gameState, stackIndex);
  } catch (e) {
    undoStack.pop();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;

  currentActionMode = null;
  actionModeData = {};
  setActionModeInfo(null);

  applyPendingGoalRewards();
}

/**
 * Consume whichever reward-tile follow-up the engine flagged. Only one can be
 * outstanding at a time (one reward tile per stack), but they are checked in
 * order so a stray flag can never be silently dropped.
 */
function applyPendingGoalRewards() {
  const turnState = gameState.turnState || {};

  if (turnState.pendingRecruit > 0) {
    const count = turnState.pendingRecruit;
    clearEntitlement('pendingRecruit');
    // Reuses the shared recruit mode — one worker per island click
    startRecruitMode(count, () => updateGameDisplay(gameState));
    return;
  }

  if (turnState.pendingMove3) {
    // Reuses the existing Move 3 flow. The bonus flag makes confirmMove3()
    // restore mainActionDone and NOT end the turn.
    startMove3Mode('pendingMove3');
    return;
  }

  if (turnState.pendingFreePagoda) {
    enterMainActionMode('pagoda');
    return;
  }

  updateGameDisplay(gameState);
}

// ---------------------------------------------------------------------------
// Side action: Complete a Private Goal
// ---------------------------------------------------------------------------

function handleClaimPrivateGoal(goalIndex, rewardChoice) {
  if (typeof goalIndex !== 'number') return;
  if (rewardChoice !== 'coins' && rewardChoice !== 'worker') return;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    completePrivateGoal(gameState, goalIndex, rewardChoice);
  } catch (e) {
    undoStack.pop();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;

  currentActionMode = null;
  actionModeData = {};
  setActionModeInfo(null);

  if (rewardChoice === 'worker') {
    // The engine put the worker in the personal supply; the rules say it is
    // RECRUITED, i.e. placed onto an island the player already occupies.
    startRecruitMode(1, () => updateGameDisplay(gameState));
  } else {
    updateGameDisplay(gameState);
  }
}

// ---------------------------------------------------------------------------
// Side action: the Crow (Karasu)
// ---------------------------------------------------------------------------

function handleCrowTake(bonusChoice) {
  if (bonusChoice !== 'recruit2' && bonusChoice !== 'coins3') return;

  const player = gameState.players[gameState.currentPlayerIndex];
  const holderIndex = gameState.crowHolder;
  const holder = holderIndex !== null && holderIndex !== undefined
    ? gameState.players[holderIndex]
    : null;

  // Same test the engine uses in takeCrowGoal()
  const firstTime = !(gameState.crowPenaltyPaid || []).includes(player.id)
    && holderIndex !== player.id;

  // The -4 VP has to be unmistakable before the player commits
  const lines = [];
  lines.push(firstTime
    ? `This is your FIRST time taking the Crow: you lose ${CROW.firstTimePenalty} VP.`
      + `\nYour score: ${player.score} -> ${player.score - CROW.firstTimePenalty}.`
    : `You have already paid the ${CROW.firstTimePenalty} VP for the Crow — this time it is free.`
      + `\nYour score stays at ${player.score}.`);
  if (holder && holder.id !== player.id) {
    lines.push(`You take the Crow from ${holder.name}. It costs them nothing.`);
  }
  lines.push(bonusChoice === 'recruit2'
    ? 'Bonus: recruit 2 workers onto islands you occupy.'
    : 'Bonus: gain 3 coins.');
  lines.push(`Holding the Crow at game end costs a further ${CROW.endGamePenalty} VP.`
    + `\nYou may spend ${CROW.returnCost} coins on any later turn to return it.`);

  if (!confirm(`Take the Crow?\n\n${lines.join('\n\n')}`)) {
    return;
  }

  isProcessing = true;
  try {
    pushUndoSnapshot();
    takeCrowGoal(gameState, bonusChoice);
  } catch (e) {
    undoStack.pop();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;

  currentActionMode = null;
  actionModeData = {};
  setActionModeInfo(null);

  if (bonusChoice === 'recruit2') {
    startRecruitMode(2, () => updateGameDisplay(gameState));
  } else {
    updateGameDisplay(gameState);
  }
}

/**
 * Spend 12 coins to send the Crow back to its board space.
 * Not a side action — it never touches the side-action slot — and available at
 * any point on your own turn.
 */
function handleCrowReturn() {
  const player = gameState.players[gameState.currentPlayerIndex];
  if (!player.isHuman) return;

  if (player.coins < CROW.returnCost) {
    alert(`Returning the Crow costs ${CROW.returnCost} coins and you have ${player.coins}.`);
    return;
  }

  if (!confirm(
    `Return the Crow to the board for ${CROW.returnCost} coins?\n\n`
    + `Coins: ${player.coins} -> ${player.coins - CROW.returnCost}.\n`
    + `This avoids the ${CROW.endGamePenalty} VP end-game penalty and does NOT use your side action.`
  )) {
    return;
  }

  isProcessing = true;
  try {
    pushUndoSnapshot();
    spendCoinsReturnCrow(gameState);
  } catch (e) {
    undoStack.pop();
    isProcessing = false;
    alert(e.message);
    return;
  }
  isProcessing = false;

  updateGameDisplay(gameState);
}

// ---------------------------------------------------------------------------
// Side action: Lucky Fish
//
// spendLuckyFish() pays the coins and the fish, fills the leftmost track slot
// and records `pendingLuckyFishAction`, but explicitly leaves PERFORMING the
// extra main action to the UI. So the whole job here is the chaining: pay, then
// drop straight into the chosen action's existing mode with the bonus flag set,
// so that mode neither needs nor consumes the turn's own main action.
// ---------------------------------------------------------------------------

function handleFishChoose(extraAction) {
  if (!['bridge', 'pagoda', 'festival'].includes(extraAction)) return;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    spendLuckyFish(gameState, extraAction);
  } catch (e) {
    undoStack.pop();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;

  currentActionMode = null;
  actionModeData = {};
  setActionModeInfo(null);

  // pendingLuckyFishAction is now set, so enterMainActionMode() picks it up as
  // the bonus flag and getActionUnavailableReason() lets the action through
  // even when mainActionDone is already true.
  enterMainActionMode(extraAction);
}

/**
 * Shared end-of-turn sequence: pass the turn, check for game end, clear any
 * active action mode, refresh the display, then either show the end screen or
 * let the AI players take their turns.
 */
function finishTurn() {
  endTurn(gameState);
  checkEndGame(gameState);

  // Clear any action mode so no stale banner or half-finished selection survives
  currentActionMode = null;
  actionModeData = {};
  bridgeMovementMode = null;
  move3Mode = null;
  recruitMode = null;
  storeMove3Data();
  storeRecruitData();
  setActionModeInfo(null);

  updateGameDisplay(gameState);

  if (gameState.gameOver) {
    showEndScreen();
  } else {
    autoPlayGame();
  }
}

// ---------------------------------------------------------------------------
// Shared worker helpers
// ---------------------------------------------------------------------------

/**
 * Worker cap for an island. The cap counts ALL players' workers, not just the
 * current player's (plan §3 Q3 — a "full island" is shared capacity). Starter
 * islands carry `tile.size === null` and are uncapped; returns null for those.
 */
function getIslandWorkerCap(gameState, islandId) {
  const island = gameState.islands[islandId];
  const size = island && island.tile ? island.tile.size : null;
  const sizeInfo = size ? ISLAND_SIZES[size] : null;
  return sizeInfo && typeof sizeInfo.workerCap === 'number' ? sizeInfo.workerCap : null;
}

/** Total workers standing on an island, across every player. */
function countAllWorkersOnIsland(island) {
  let total = 0;
  for (const playerId in island.workers) {
    total += island.workers[playerId] || 0;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Shared recruit-worker mode
//
// Used by Crow (2 workers), Private Goal (1 worker) and the `recruit2` public
// goal reward tile. Each click places one worker from the personal supply onto
// an island the player already occupies, respecting the shared worker cap.
// ---------------------------------------------------------------------------

/**
 * Enter recruit mode. `count` workers are placed one per island click; when the
 * last one lands (or the player runs out of supply / legal islands) the mode
 * exits and `onComplete` is called. Never deadlocks: if the player cannot place
 * anything at all, `onComplete` runs immediately.
 */
export function startRecruitMode(count, onComplete) {
  if (!gameState) return;
  const player = gameState.players[gameState.currentPlayerIndex];

  recruitMode = {
    // If the supply is short, place what we can rather than blocking the turn
    count: Math.max(0, Math.min(count, player.workersInPersonalSupply)),
    requested: count,
    placed: 0,
    onComplete: typeof onComplete === 'function' ? onComplete : null,
    legalIslands: [],
  };
  currentActionMode = 'recruit';
  actionModeData = {};

  if (recruitMode.count === 0 || getRecruitTargets(gameState).length === 0) {
    finishRecruitMode();
    return;
  }

  refreshRecruitMode();
}

/** Islands the current player may recruit onto right now. */
function getRecruitTargets(gameState) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const targets = [];

  if (player.workersInPersonalSupply <= 0) return targets;

  for (const islandDef of gameState.board.islands) {
    const island = gameState.islands[islandDef.id];
    if ((island.workers[player.id] || 0) === 0) continue;

    const cap = getIslandWorkerCap(gameState, island.id);
    if (cap !== null && countAllWorkersOnIsland(island) >= cap) continue;

    targets.push(island.id);
  }

  return targets;
}

function refreshRecruitMode() {
  if (!recruitMode) return;

  recruitMode.legalIslands = getRecruitTargets(gameState);

  const remaining = recruitMode.count - recruitMode.placed;
  setActionModeInfo(
    'recruit',
    `Place ${remaining} worker${remaining === 1 ? '' : 's'}. Click islands you occupy.`
  );
  storeRecruitData();
  updateGameDisplay(gameState);
}

function handleRecruitClick(islandId) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const island = gameState.islands[islandId];
  if (!island) return;

  if ((island.workers[player.id] || 0) === 0) {
    alert(`You need a worker already on ${islandId} before you can recruit there.`);
    return;
  }

  if (player.workersInPersonalSupply <= 0) {
    alert('No workers left in your personal supply.');
    finishRecruitMode();
    return;
  }

  const cap = getIslandWorkerCap(gameState, islandId);
  if (cap !== null && countAllWorkersOnIsland(island) >= cap) {
    alert(`${islandId} is full — ${cap} workers is its cap, counting every player's workers.`);
    return;
  }

  island.workers[player.id] = (island.workers[player.id] || 0) + 1;
  player.workersInPersonalSupply -= 1;
  recruitMode.placed += 1;

  const done = recruitMode.placed >= recruitMode.count
    || player.workersInPersonalSupply <= 0
    || getRecruitTargets(gameState).length === 0;

  if (done) {
    finishRecruitMode();
  } else {
    refreshRecruitMode();
  }
}

function finishRecruitMode() {
  const onComplete = recruitMode ? recruitMode.onComplete : null;

  recruitMode = null;
  currentActionMode = null;
  actionModeData = {};
  storeRecruitData();
  setActionModeInfo(null);
  updateGameDisplay(gameState);

  if (onComplete) onComplete();
}

function storeRecruitData() {
  const modeInfo = document.getElementById('actionModeInfo');
  if (!modeInfo) return;
  modeInfo.dataset.recruitData = recruitMode
    ? JSON.stringify({
        count: recruitMode.count,
        requested: recruitMode.requested,
        placed: recruitMode.placed,
        legalIslands: recruitMode.legalIslands,
      })
    : '{}';
}

// ---------------------------------------------------------------------------
// Move 3
//
// Movements are queued as previews and applied in a single move3() call on
// confirm — the engine applies every movement at once, so applying them to the
// board as they are chosen would double-apply them. This mirrors the bridge
// worker-movement dialog, which likewise previews counts and only mutates
// gameState at `bridgeMovementConfirm`.
// ---------------------------------------------------------------------------

/**
 * `bonusFlag` (optional) is the turnState flag that paid for this Move 3 — only
 * ever 'pendingMove3', since Lucky Fish may not buy a Move 3. When set, the
 * confirmed move restores `mainActionDone` and does NOT end the turn.
 */
function startMove3Mode(bonusFlag = null) {
  move3Mode = {
    bonusFlag,
    movements: [],        // [{ path: [islandId, ...], cost }]
    sourceIslandId: null,
    sources: {},          // islandId -> workers available to move
    destinations: {},     // islandId -> { path, cost }
    blocked: {},          // islandId -> { cost, reason }
    deltas: {},           // islandId -> net worker change once confirmed
    coinsSpent: 0,
    coinsAvailable: 0,
  };
  currentActionMode = 'move3';
  actionModeData = {};
  refreshMove3Mode();
}

/**
 * The first bridge in `gameState.bridges` spanning two islands.
 *
 * Deliberately mirrors the engine's `validateWorkerPath`, which walks the path
 * segment by segment and takes the first matching bridge it finds. Several
 * bridges may span the same pair of islands, so choosing differently here would
 * mean showing a toll the engine does not charge (or vice versa).
 */
function findFirstBridgeBetween(gameState, islandA, islandB) {
  for (const bridge of gameState.bridges) {
    const conn = gameState.board.connections.find(c => c.id === bridge.connectionId);
    if (!conn) continue;
    if ((conn.from === islandA && conn.to === islandB) ||
        (conn.from === islandB && conn.to === islandA)) {
      return bridge;
    }
  }
  return null;
}

/** Adjacency list of bridged islands: own bridges cost 0, opponents' cost 1. */
function buildMovementGraph(gameState, playerId) {
  const adjacency = {};

  for (const conn of gameState.board.connections) {
    const bridge = findFirstBridgeBetween(gameState, conn.from, conn.to);
    if (!bridge) continue;

    const cost = bridge.ownerId === playerId ? 0 : 1;
    if (!adjacency[conn.from]) adjacency[conn.from] = [];
    if (!adjacency[conn.to]) adjacency[conn.to] = [];
    adjacency[conn.from].push({ to: conn.to, cost });
    adjacency[conn.to].push({ to: conn.from, cost });
  }

  return adjacency;
}

/**
 * Cheapest-toll search from `sourceIslandId`. Dijkstra rather than plain BFS:
 * tolls accumulate per bridge crossed, so the cheapest route is not necessarily
 * the shortest one. Full islands are left in the graph deliberately — a worker
 * may pass through a full island, it just may not stop there.
 */
function findCheapestRoutes(gameState, playerId, sourceIslandId) {
  const adjacency = buildMovementGraph(gameState, playerId);
  const dist = { [sourceIslandId]: 0 };
  const prev = {};
  const visited = {};

  while (true) {
    let current = null;
    for (const id in dist) {
      if (visited[id]) continue;
      if (current === null || dist[id] < dist[current]) current = id;
    }
    if (current === null) break;
    visited[current] = true;

    for (const edge of (adjacency[current] || [])) {
      const candidate = dist[current] + edge.cost;
      if (!(edge.to in dist) || candidate < dist[edge.to]) {
        dist[edge.to] = candidate;
        prev[edge.to] = current;
      }
    }
  }

  return { dist, prev };
}

function reconstructPath(prev, sourceIslandId, destIslandId) {
  const path = [destIslandId];
  let current = destIslandId;

  while (current !== sourceIslandId) {
    current = prev[current];
    if (current === undefined) return null;
    path.unshift(current);
  }

  return path;
}

/**
 * Worker counts as they will stand once the queued movements are applied — the
 * board itself is untouched until confirm, but legality has to be judged
 * against the state the engine will actually see.
 *
 * `totals` (every player, used for worker caps) reflects both departures and
 * arrivals. `available` counts only workers that have not yet been given a
 * move: an arrival does not become movable, because the action moves up to
 * three *workers*, not three *hops*.
 */
function projectWorkerCounts(gameState, movements, playerId) {
  const totals = {};
  const available = {};

  for (const id in gameState.islands) {
    const workers = gameState.islands[id].workers;
    let total = 0;
    for (const pid in workers) total += workers[pid] || 0;
    totals[id] = total;
    available[id] = workers[playerId] || 0;
  }

  for (const movement of movements) {
    const from = movement.path[0];
    const to = movement.path[movement.path.length - 1];
    totals[from] -= 1;
    totals[to] += 1;
    available[from] -= 1;
  }

  return { totals, available };
}

function refreshMove3Mode() {
  if (!move3Mode) return;

  const player = gameState.players[gameState.currentPlayerIndex];
  const projected = projectWorkerCounts(gameState, move3Mode.movements, player.id);

  move3Mode.coinsSpent = move3Mode.movements.reduce((sum, m) => sum + m.cost, 0);
  move3Mode.coinsAvailable = player.coins - move3Mode.coinsSpent;

  // Net worker change per island, for the preview badges on the board
  move3Mode.deltas = {};
  for (const movement of move3Mode.movements) {
    const from = movement.path[0];
    const to = movement.path[movement.path.length - 1];
    move3Mode.deltas[from] = (move3Mode.deltas[from] || 0) - 1;
    move3Mode.deltas[to] = (move3Mode.deltas[to] || 0) + 1;
  }

  // Which islands still have a worker of ours left to move
  move3Mode.sources = {};
  if (move3Mode.movements.length < MOVE3_MAX) {
    for (const id in gameState.islands) {
      if (projected.available[id] > 0) move3Mode.sources[id] = projected.available[id];
    }
  }
  if (move3Mode.sourceIslandId && !move3Mode.sources[move3Mode.sourceIslandId]) {
    move3Mode.sourceIslandId = null;
  }

  // Reachable destinations for the currently selected worker
  move3Mode.destinations = {};
  move3Mode.blocked = {};

  if (move3Mode.sourceIslandId) {
    const source = move3Mode.sourceIslandId;
    const { dist, prev } = findCheapestRoutes(gameState, player.id, source);

    for (const id in dist) {
      if (id === source) continue;

      const cost = dist[id];
      const path = reconstructPath(prev, source, id);
      if (!path) continue;

      const cap = getIslandWorkerCap(gameState, id);
      if (cap !== null && projected.totals[id] + 1 > cap) {
        // Reachable, and passable, but the worker cannot stop here
        move3Mode.blocked[id] = { cost, reason: 'full', cap };
        continue;
      }

      if (cost > move3Mode.coinsAvailable) {
        move3Mode.blocked[id] = { cost, reason: 'coins', cap };
        continue;
      }

      move3Mode.destinations[id] = { path, cost };
    }
  }

  const used = move3Mode.movements.length;
  const bonusPrefix = move3Mode.bonusFlag ? `${describeEntitlement(move3Mode.bonusFlag)} — ` : '';
  let message;
  if (move3Mode.sourceIslandId) {
    message = `Moving a worker from ${move3Mode.sourceIslandId}. Click a highlighted destination `
      + `(toll shown on the island), or click ${move3Mode.sourceIslandId} again to pick a different worker.`;
  } else if (used >= MOVE3_MAX) {
    message = `${used}/${MOVE3_MAX} moves used — confirm to apply them.`;
  } else {
    message = `Move up to 3 workers. Click an island where you have a worker. (${used}/${MOVE3_MAX} moves used)`;
  }
  setActionModeInfo('move3', bonusPrefix + message);

  storeMove3Data();
  updateGameDisplay(gameState);
}

function handleMove3IslandClick(islandId) {
  if (!move3Mode) return;

  // No worker selected yet — this click chooses the source island. Workers on
  // an island are interchangeable, so there is nothing more to pick than the
  // island itself; the queued move simply decrements the count there.
  if (!move3Mode.sourceIslandId) {
    if (move3Mode.movements.length >= MOVE3_MAX) {
      alert(`You have already queued ${MOVE3_MAX} moves. Confirm them, or undo one first.`);
      return;
    }
    if (!move3Mode.sources[islandId]) {
      alert(`You have no worker left on ${islandId} to move.`);
      return;
    }
    move3Mode.sourceIslandId = islandId;
    refreshMove3Mode();
    return;
  }

  // Clicking the source again deselects it
  if (islandId === move3Mode.sourceIslandId) {
    move3Mode.sourceIslandId = null;
    refreshMove3Mode();
    return;
  }

  const destination = move3Mode.destinations[islandId];
  if (!destination) {
    const blocked = move3Mode.blocked[islandId];
    if (blocked && blocked.reason === 'full') {
      alert(`${islandId} is full (cap ${blocked.cap}, counting every player's workers). `
        + 'A worker may pass through a full island but may not stop on one.');
    } else if (blocked && blocked.reason === 'coins') {
      alert(`Reaching ${islandId} costs ${blocked.cost} coin(s) in tolls and you only have `
        + `${move3Mode.coinsAvailable} left after the moves already queued.`);
    } else {
      alert(`${islandId} is not reachable from ${move3Mode.sourceIslandId} along the bridge network.`);
    }
    return;
  }

  move3Mode.movements.push({ path: destination.path.slice(), cost: destination.cost });
  move3Mode.sourceIslandId = null;
  refreshMove3Mode();
}

function confirmMove3() {
  if (!move3Mode) return;

  const movements = move3Mode.movements.map(m => ({ path: m.path.slice() }));
  const bonusFlag = move3Mode.bonusFlag;

  // Nothing queued — leave the mode without burning the main action
  if (movements.length === 0) {
    cancelMove3();
    return;
  }

  // move3() sets mainActionDone unconditionally. For a bonus Move 3 (the
  // `move3` reward tile) the player's own main action must survive it.
  const mainActionBefore = !!gameState.turnState.mainActionDone;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    move3(gameState, movements);
  } catch (e) {
    console.error('[confirmMove3] move3 failed:', e.message);
    alert(e.message);
    undoStack.pop();
    isProcessing = false;
    refreshMove3Mode();
    return;
  }
  isProcessing = false;

  if (bonusFlag) {
    gameState.turnState.mainActionDone = mainActionBefore;
    clearEntitlement(bonusFlag);
    // A bonus Move 3 is not the turn's main action, so the turn carries on
    clearMove3Mode();
    updateGameDisplay(gameState);
    return;
  }

  clearMove3Mode();
  finishTurn();
}

function cancelMove3() {
  clearMove3Mode();
  updateGameDisplay(gameState);
}

function clearMove3Mode() {
  move3Mode = null;
  currentActionMode = null;
  actionModeData = {};
  storeMove3Data();
  setActionModeInfo(null);
}

function storeMove3Data() {
  const modeInfo = document.getElementById('actionModeInfo');
  if (!modeInfo) return;
  modeInfo.dataset.move3Data = move3Mode
    ? JSON.stringify({
        max: MOVE3_MAX,
        movements: move3Mode.movements,
        sourceIslandId: move3Mode.sourceIslandId,
        sources: move3Mode.sources,
        destinations: move3Mode.destinations,
        blocked: move3Mode.blocked,
        deltas: move3Mode.deltas,
        coinsSpent: move3Mode.coinsSpent,
        coinsAvailable: move3Mode.coinsAvailable,
      })
    : '{}';
}

function completeActionMode() {
  if (!currentActionMode) return;

  isProcessing = true;

  // An action taken on an entitlement (Lucky Fish extra action, free pagoda
  // floor) is EXTRA: the engine's buildX() sets mainActionDone regardless, so
  // the flag is captured here and put back once the action has landed.
  const bonusFlag = actionModeData.bonusFlag || null;
  const mainActionBefore = !!(gameState.turnState && gameState.turnState.mainActionDone);

  try {
    // Save undo snapshot
    pushUndoSnapshot();

    let action = { type: currentActionMode };

    // Build action object based on mode and data
    try {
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
    } catch (switchErr) {
      console.error('[completeActionMode] Error building action:', switchErr.message);
      throw switchErr;
    }

    // Execute action
    executeAction(gameState, action);

    // The action succeeded, so the entitlement is spent: give the main action
    // back and clear the flag so it cannot be used a second time.
    if (bonusFlag) {
      gameState.turnState.mainActionDone = mainActionBefore;
      clearEntitlement(bonusFlag);
    }

    // If bridge was just built, enter movement phase
    if (currentActionMode === 'bridge') {
      const connection = gameState.board.connections.find(c => c.id === actionModeData.selectedConnectionId);
      try {
        bridgeMovementMode = {
          connectionId: connection.id,
          fromIslandId: connection.from,
          toIslandId: connection.to,
          fromToCount: 0,
          toFromCount: 0,
          // A bonus bridge must not end the turn when its movement is confirmed
          bonus: !!bonusFlag,
        };
        setActionModeInfo('bridgeMovement', `Move workers across the bridge (optional - click confirm to finish)`);
      } catch (modeErr) {
        console.error('[completeActionMode] Error setting up movement mode:', modeErr.message);
        throw modeErr;
      }
      storeBridgeMovementData();
      currentActionMode = null;
      actionModeData = {};
    } else {
      // Clear action mode for non-bridge actions
      setActionModeInfo(null);
      currentActionMode = null;
      actionModeData = {};
    }

    updateGameDisplay(gameState);
  } catch (e) {
    console.error('[completeActionMode] Caught error:', e.message, e.stack);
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

  // Any half-built selection refers to the state we just discarded
  currentActionMode = null;
  actionModeData = {};
  bridgeMovementMode = null;
  move3Mode = null;
  recruitMode = null;
  storeMove3Data();
  storeRecruitData();
  setActionModeInfo(null);

  updateGameDisplay(gameState);
}

function pushUndoSnapshot() {
  try {
    const snapshot = JSON.parse(JSON.stringify(gameState));
    undoStack.push(snapshot);
  } catch (e) {
    console.error('Error creating undo snapshot:', e.message);
    throw e;
  }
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

function storeBridgeMovementData() {
  const modeInfo = document.getElementById('actionModeInfo');
  if (modeInfo && bridgeMovementMode) {
    const dataStr = JSON.stringify(bridgeMovementMode);
    modeInfo.dataset.bridgeMovementData = dataStr;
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

/**
 * Hook for the later action phases (Crow, Private Goal, the `recruit2` reward
 * tile) and for browser-driven tests: recruit mode has no button of its own, so
 * it needs a callable entry point.
 */
if (typeof window !== 'undefined') {
  window.fireflyUI = {
    startRecruitMode,
    getGameState: () => gameState,
    getMove3Mode: () => move3Mode,
    getActionMode: () => currentActionMode,
    getActionModeData: () => actionModeData,
    // Browser tests need to drive panel buttons that only exist in some states
    dispatch: (action) => onPlayerAction(action),
    refresh: () => updateGameDisplay(gameState),
  };
}

// Start the game
main();
