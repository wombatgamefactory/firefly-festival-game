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
  spendLuckyFish,
} from '../engine/game.js';
import { ISLAND_SIZES, CROW, LUCKY_FISH_COSTS } from '../engine/rules.js';
import { getIslandName } from '../engine/boards.js';
import { renderSetupScreen } from './setup.js';
import {
  showFestivalScoreModal,
  renderGameScreen,
  updateGameDisplay,
  renderEndScreen,
  setActionModeInfo,
  getActionModeInfo,
  pendingEntitlementFor,
  describeEntitlement,
  getFestivalBlockReason,
  getPagodaBlockReason,
  nextLuckyFishForPlayer,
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
        const result = executeAction(gameState, decision);
        updateGameDisplay(gameState);
        // A rival's festival can swing 25 points; hold the bot loop until the
        // player has read the breakdown and pressed OK.
        if (decision.type === 'festival' && result) {
          await showFestivalResult(result);
        }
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

/**
 * Apply an action to the game state and pass back whatever the engine reported.
 * Only holdFestival() returns anything today — its scoring breakdown, which the
 * caller shows in the festival modal.
 */
function executeAction(gameState, action) {
  switch (action.type) {
    case 'bridge':
      buildBridge(gameState, action.connectionId, action.workerMovements || [], action.cells || []);
      break;

    case 'pagoda':
      buildPagoda(gameState, action.islandId);
      break;

    case 'festival':
      return holdFestival(gameState, action.islandId);

    case 'move3':
      if (action.movements) {
        move3(gameState, action.movements);
      }
      break;

    case 'completePublicGoal':
      completePublicGoal(gameState, action.stackIndex);
      break;

    case 'completePrivateGoal':
      completePrivateGoal(gameState, action.goalIndex);
      break;

    default:
      throw new Error(`Unknown action type: ${action.type}`);
  }

  return null;
}

/** Show the festival breakdown and resolve once the player presses OK. */
function showFestivalResult(result) {
  return new Promise(resolve => {
    if (!result) {
      resolve();
      return;
    }
    showFestivalScoreModal(result, resolve);
  });
}

function onPlayerAction(actionOrType) {
  if (isProcessing || gameState.gameOver) {
    return;
  }

  // Handle both string action type and full action object
  let action = typeof actionOrType === 'string'
    ? { type: actionOrType }
    : actionOrType;

  // End Turn — always available, cancels any active action mode first.
  //
  // Only an unused MAIN action asks for confirmation. Skipping the side action
  // is a normal, deliberate play and needs no reminder: pressing End Turn is
  // the player saying they are done.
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
  // (R2: there is no `crowReturn` any more — the Crow has no buyback.)

  if (action.type === 'cancelMode') {
    cancelSimpleMode();
    return;
  }

  if (action.type === 'claimPublicGoal') {
    handleClaimPublicGoal(action.stackIndex);
    return;
  }

  if (action.type === 'claimPrivateGoal') {
    handleClaimPrivateGoal(action.goalIndex);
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

  // Move 3 mode — pick a worker, pick a destination, and the worker moves. Up
  // to three times; each movement is applied as it is made.
  if (currentActionMode === 'move3' && move3Mode) {
    if (action.type === 'selectIsland') {
      handleMove3IslandClick(action.islandId);
      return;
    }
    if (action.type === 'move3Done') {
      finishMove3();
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
        setActionModeInfo('bridge', `Selected ${getIslandName(action.islandId)}. Click a starting location on the edge.`);
        updateGameDisplay(gameState);
        return;
      }
    } else if (currentActionMode === 'pagoda' || currentActionMode === 'festival') {
      // Single island selection. The side-action modes (publicGoal, privateGoal,
      // crow, fish) are driven from their panel, so an island click means
      // nothing there and must not fall through to completeActionMode().
      //
      // The two rule checks below exist so the player gets a sentence naming the
      // real blocker instead of a raw engine throw. The engine still enforces
      // both — this is the explanation layer, not the enforcement layer.

      // B4 and the rest of §5.2 — start island, Sōrin cap, max height, no worker
      if (currentActionMode === 'pagoda') {
        const blocked = getPagodaBlockReason(
          gameState, action.islandId, gameState.currentPlayerIndex);
        if (blocked) {
          alert(`You cannot build a pagoda on ${action.islandId}.\n\n${blocked}`);
          return;
        }
      }

      // B1/B2 — minimum pagoda height and bridges-touching-the-island
      if (currentActionMode === 'festival') {
        const blocked = getFestivalBlockReason(
          gameState, action.islandId, gameState.currentPlayerIndex);
        if (blocked) {
          alert(`You cannot hold a festival on ${getIslandName(action.islandId)}.\n\n${blocked}`);
          return;
        }
      }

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

    // Left and right are the DIALOG's sides (the clicked island is always the
    // left one), not the connection's stored order — reading the connection
    // here would send workers the opposite way for a bridge built "backwards".
    const { fromIslandId, toIslandId } = bridgeMovementMode;

    const workerMovements = [];
    for (let i = 0; i < bridgeMovementMode.fromToCount; i++) {
      workerMovements.push({ from: fromIslandId, to: toIslandId });
    }
    for (let i = 0; i < bridgeMovementMode.toFromCount; i++) {
      workerMovements.push({ from: toIslandId, to: fromIslandId });
    }

    // Apply the worker movements to the gameState
    const player = gameState.players[gameState.currentPlayerIndex];
    const fromIsland = gameState.islands[fromIslandId];
    const toIsland = gameState.islands[toIslandId];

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

    // Confirming the movement finishes the BRIDGE, not the turn. A turn is one
    // main action plus an optional side action in either order (§4), so ending
    // it here stole the side action: build a bridge and the turn was over
    // before the player could spend a Lucky Fish or claim a goal. Pagoda and
    // festival never did this, which is why it looked like the turn was only
    // sometimes being skipped. The player presses End Turn when they are done.
    //
    // A `W` water reward collected by this bridge left
    // turnState.pendingBridgeRecruit set (R7); those workers are placed before
    // anything else, so the board is settled before the player picks again.
    bridgeMovementMode = null;
    currentActionMode = null;
    actionModeData = {};
    setActionModeInfo(null);

    applyPendingRecruits(() => updateGameDisplay(gameState));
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
    privateGoal: 'Reveal a private goal you have met to score its VP.',
    crow: `Taking the Crow costs ${CROW.takeCost} VP every time and needs `
      + `${CROW.entryRequirement}+ VP. Choose your bonus.`,
    fish: 'Place one of your own fish (your next costs '
      + `${LUCKY_FISH_COSTS.join(' / ')} coins), then take an extra `
      + 'Bridge / Pagoda / Move 3 / Festival action.',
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

/**
 * Clear the flag on turnState that paid for an extra action, once it is spent.
 *
 * R4 removed the reward tiles, so `pendingLuckyFishAction` is now the only
 * entitlement there is. It is a string ('bridge' | 'pagoda' | 'move3' |
 * 'festival'), so it clears to null rather than to false.
 */
function clearEntitlement(flag) {
  if (!flag || !gameState.turnState) return;
  if (flag === 'pendingLuckyFishAction') {
    gameState.turnState.pendingLuckyFishAction = null;
  }
}

// ---------------------------------------------------------------------------
// Side action: Complete a Public Goal
// ---------------------------------------------------------------------------

/**
 * Claim the top card of a public goal stack.
 *
 * R4: a public goal awards ONLY the VP printed on the card. There are no reward
 * tiles, so claiming one never chains into a follow-up mode — the engine
 * enforces the condition (it throws "Goal not met: ..."), applies the VP, and
 * that is the whole action. This is a SIDE action: the main action is untouched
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

  applyPendingRecruits();
}

/**
 * Place any workers the engine says the player is owed (R7).
 *
 * There are two DIFFERENT kinds of owed worker and they are not
 * interchangeable, because where the worker may go depends on how it was
 * obtained:
 *
 *   turnState.pendingStartIslandRecruit  (a number)
 *     The Crow bonus. Each worker goes on EITHER START ISLAND, player's choice.
 *     (Private goals no longer recruit at all — R11 — and the medium-island
 *     pagoda reward places its own workers on that island — R10.)
 *
 *   turnState.pendingBridgeRecruit  ({ count, islands: [fromId, toId] } | null)
 *     A `W` water reward collected by a bridge just built. Each worker goes on
 *     ONE OF THE TWO ISLANDS THAT BRIDGE CONNECTS, player's choice. A single
 *     bridge can collect two W tiles, hence the count.
 *
 * Bridge recruits are offered first because they are tied to the bridge the
 * player just built and are the more surprising of the two. Both flows chain,
 * so a turn that owes both resolves both before `onDone` runs.
 *
 * The flags live on turnState and are cleared here as they are consumed, so a
 * worker can never be placed twice or leak into the next turn.
 */
function applyPendingRecruits(onDone) {
  const finish = typeof onDone === 'function' ? onDone : () => updateGameDisplay(gameState);
  const turnState = gameState.turnState || {};

  const bridgeRecruit = turnState.pendingBridgeRecruit;
  if (bridgeRecruit && bridgeRecruit.count > 0 && Array.isArray(bridgeRecruit.islands)) {
    const count = bridgeRecruit.count;
    const islands = bridgeRecruit.islands.slice();
    gameState.turnState.pendingBridgeRecruit = null;
    startRecruitMode(count, () => applyPendingRecruits(onDone), {
      source: 'bridge',
      islands,
    });
    return;
  }

  if (turnState.pendingStartIslandRecruit > 0) {
    const count = turnState.pendingStartIslandRecruit;
    gameState.turnState.pendingStartIslandRecruit = 0;
    startRecruitMode(count, () => applyPendingRecruits(onDone), { source: 'start' });
    return;
  }

  finish();
}

// ---------------------------------------------------------------------------
// Side action: Complete a Private Goal
// ---------------------------------------------------------------------------

/**
 * R11 (Dean, 26 July 2026): a private goal pays its printed VP and nothing else.
 * There is no reward choice and no recruit to place, so this neither takes a
 * choice nor chains into recruit mode — it just claims and refreshes.
 */
function handleClaimPrivateGoal(goalIndex) {
  if (typeof goalIndex !== 'number') return;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    completePrivateGoal(gameState, goalIndex);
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

  updateGameDisplay(gameState);
}

// ---------------------------------------------------------------------------
// Side action: the Crow (Karasu)
// ---------------------------------------------------------------------------

/**
 * Take the Crow (§7.3, R2).
 *
 * The 4 VP is charged on EVERY take — there is no "you have already paid once"
 * discount — and you need 4+ VP before you may take it at all. There is also no
 * buyback: once you hold it, the only escape is a rival taking it off you. The
 * confirm dialog has to say all three things, because a player who takes the
 * Crow twice under the old rules paid 4 VP; under these rules they pay 8.
 */
function handleCrowTake(bonusChoice) {
  if (bonusChoice !== 'recruit2' && bonusChoice !== 'coins3') return;

  const player = gameState.players[gameState.currentPlayerIndex];
  const holderIndex = gameState.crowHolder;
  const holder = holderIndex !== null && holderIndex !== undefined
    ? gameState.players[holderIndex]
    : null;

  // Entry requirement, mirrored from takeCrowGoal() so the player is refused
  // here with an explanation rather than by a raw engine throw
  if (player.score < CROW.entryRequirement) {
    alert(`You need at least ${CROW.entryRequirement} VP to take the Crow, and you have `
      + `${player.score}.`);
    return;
  }

  const lines = [];
  lines.push(`Taking the Crow costs ${CROW.takeCost} VP. This is charged EVERY time you take `
    + `it, not just the first.\nYour score: ${player.score} -> ${player.score - CROW.takeCost}.`);
  if (holder && holder.id !== player.id) {
    lines.push(`You take the Crow from ${holder.name}. It costs them nothing.`);
  } else if (holder && holder.id === player.id) {
    lines.push(`You already hold the Crow — you are paying ${CROW.takeCost} VP again purely `
      + 'for another bonus.');
  }
  lines.push(bonusChoice === 'recruit2'
    ? 'Bonus: recruit 2 workers, placed on either start island.'
    : 'Bonus: gain 3 coins.');
  lines.push(`While you hold it you gain ${CROW.incomePerTurn} coins at the start of each of `
    + `your turns.\nHolding it at game end costs ${CROW.endGamePenalty} VP, and there is no `
    + 'way to give it back — only another player taking it will free you.');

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

  // R7: `recruit2` sets turnState.pendingStartIslandRecruit — the two workers
  // go on a START island, not on any island the player occupies.
  applyPendingRecruits();
}

// ---------------------------------------------------------------------------
// Side action: Lucky Fish
//
// spendLuckyFish() pays the coins and the fish, advances THIS PLAYER'S own
// 3/5/7 track (R1 — `player.fishPlaced++`, no shared board strip) and records
// `pendingLuckyFishAction`, but explicitly leaves PERFORMING the extra main
// action to the UI. So the whole job here is the chaining: pay, then drop
// straight into the chosen action's existing mode with the bonus flag set, so
// that mode neither needs nor consumes the turn's own main action.
//
// B8: all FOUR main actions are allowed, Move 3 included. The old allow-list
// excluded it, which the rules never did (§7.4).
// ---------------------------------------------------------------------------

function handleFishChoose(extraAction) {
  if (!['bridge', 'pagoda', 'move3', 'festival'].includes(extraAction)) return;

  // R1 — the price comes off THIS player's own ladder. Checked here as well as
  // in the panel so the player gets the number, not an engine throw.
  const player = gameState.players[gameState.currentPlayerIndex];
  const next = nextLuckyFishForPlayer(player);
  if (!next) {
    alert('All 3 of your fish are already in the Palace. They come back when a festival is '
      + 'held on an island where you have a worker.');
    return;
  }
  if (player.coins < next.cost) {
    alert(`Your next fish costs ${next.cost} coins and you have ${player.coins}.`);
    return;
  }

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
 *
 * A worker owed by a `W` water reward (or by the Crow) is placed FIRST. The
 * reward is already earned by the time the debt is recorded, but endTurn()
 * rebuilds turnState from scratch, so anything still outstanding when the turn
 * flips is gone. Only the bridge-movement dialog's Confirm button used to chase
 * these, which meant a player who built a bridge over a `W` tile and then
 * pressed End Turn — rather than confirming a movement they did not want — lost
 * the worker with no message at all.
 *
 * applyPendingRecruits() clears each flag as it consumes it, so recursing back
 * into finishTurn() runs the real end-of-turn exactly once.
 */
function finishTurn() {
  const turnState = gameState.turnState || {};
  const owesBridgeRecruit = !!(turnState.pendingBridgeRecruit
    && turnState.pendingBridgeRecruit.count > 0);

  if (owesBridgeRecruit || turnState.pendingStartIslandRecruit > 0) {
    // Drop the bridge-movement dialog first: it is finished with, and leaving it
    // up would cover the board the placement has to be clicked on.
    bridgeMovementMode = null;
    storeBridgeMovementData();
    currentActionMode = null;
    actionModeData = {};
    setActionModeInfo(null);

    applyPendingRecruits(finishTurn);
    return;
  }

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
// Shared recruit-worker mode (R7)
//
// A recruited worker does NOT go "onto any island you occupy". Where it may go
// is determined by how it was obtained, and the two cases are disjoint:
//
//   source: 'start'  -- Crow bonus, private-goal bonus, medium-island pagoda
//                       reward. Legal targets: the two START islands, only.
//   source: 'bridge' -- a `W` water reward collected by a bridge just built.
//                       Legal targets: exactly the two islands that bridge
//                       connects, named in turnState.pendingBridgeRecruit.
//
// In both cases the shared worker cap still applies (all players counted), and
// a start island is uncapped because it carries no tile.
// ---------------------------------------------------------------------------

/**
 * Enter recruit mode. `count` workers are placed one per island click; when the
 * last one lands (or the player runs out of supply / legal islands) the mode
 * exits and `onComplete` is called. Never deadlocks: if the player cannot place
 * anything at all, `onComplete` runs immediately.
 *
 * `options`:
 *   source  'start' (default) | 'bridge' — which R7 rule applies
 *   islands for source 'bridge', the two island ids the new bridge connects
 */
export function startRecruitMode(count, onComplete, options = {}) {
  if (!gameState) return;
  const player = gameState.players[gameState.currentPlayerIndex];

  recruitMode = {
    // If the supply is short, place what we can rather than blocking the turn
    count: Math.max(0, Math.min(count, player.workersInPersonalSupply)),
    requested: count,
    placed: 0,
    source: options.source === 'bridge' ? 'bridge' : 'start',
    bridgeIslands: Array.isArray(options.islands) ? options.islands.slice() : [],
    onComplete: typeof onComplete === 'function' ? onComplete : null,
    legalIslands: [],
  };
  currentActionMode = 'recruit';
  actionModeData = {};

  // A recruit that cannot be taken has to SAY so. Bailing out quietly here made
  // an earned reward look like a bug: the bridge crossed the `W` tile, the tile
  // disappeared under it, and nothing whatever happened on screen.
  if (recruitMode.count === 0 || currentRecruitTargets().length === 0) {
    const what = recruitMode.source === 'bridge'
      ? `The water reward on your new bridge owes you ${count} worker${count === 1 ? '' : 's'}`
      : `You are owed ${count} recruited worker${count === 1 ? '' : 's'}`;
    const why = player.workersInPersonalSupply <= 0
      ? 'but your personal supply is empty — every one of your workers is already on the board.'
      : (recruitMode.source === 'bridge'
        ? `but ${recruitMode.bridgeIslands.join(' and ')} are both full, and the worker must go on `
          + 'one of the two islands the bridge connects.'
        : 'but both start islands are full.');
    alert(`${what}, ${why}`);

    finishRecruitMode();
    return;
  }

  refreshRecruitMode();
}

/**
 * The islands a `pendingStartIslandRecruit` worker may be placed on (R7): the
 * board's START islands, and nothing else. A start island carries no tile and
 * so has no worker cap, but the cap check is kept anyway so a future capped
 * starter cannot silently overflow.
 *
 * Exported because `tests/rules-audit.mjs` verifies R7 against it directly —
 * "start islands only" is a rule, not an implementation detail.
 */
export function getRecruitTargets(gameState) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const targets = [];

  if (player.workersInPersonalSupply <= 0) return targets;

  for (const islandDef of gameState.board.islands) {
    const island = gameState.islands[islandDef.id];
    if (!island.isStarter) continue;

    const cap = getIslandWorkerCap(gameState, island.id);
    if (cap !== null && countAllWorkersOnIsland(island) >= cap) continue;

    targets.push(island.id);
  }

  return targets;
}

/**
 * The islands a `pendingBridgeRecruit` worker may be placed on (R7): exactly
 * the two islands the newly built bridge connects, player's choice between them.
 */
export function getBridgeRecruitTargets(gameState, islandIds) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const targets = [];

  if (player.workersInPersonalSupply <= 0) return targets;

  for (const islandId of (islandIds || [])) {
    const island = gameState.islands[islandId];
    if (!island) continue;

    const cap = getIslandWorkerCap(gameState, islandId);
    if (cap !== null && countAllWorkersOnIsland(island) >= cap) continue;

    targets.push(islandId);
  }

  return targets;
}

/** Legal targets for whichever recruit flow is currently running. */
function currentRecruitTargets() {
  if (!recruitMode) return [];
  return recruitMode.source === 'bridge'
    ? getBridgeRecruitTargets(gameState, recruitMode.bridgeIslands)
    : getRecruitTargets(gameState);
}

function refreshRecruitMode() {
  if (!recruitMode) return;

  recruitMode.legalIslands = currentRecruitTargets();

  const remaining = recruitMode.count - recruitMode.placed;
  const where = recruitMode.source === 'bridge'
    ? `either island the new bridge connects (${recruitMode.bridgeIslands.join(' or ')})`
    : 'either start island';
  setActionModeInfo(
    'recruit',
    `Place ${remaining} worker${remaining === 1 ? '' : 's'} on ${where}.`
  );
  storeRecruitData();
  updateGameDisplay(gameState);
}

function handleRecruitClick(islandId) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const island = gameState.islands[islandId];
  if (!island || !recruitMode) return;

  // R7 — the legal set is fixed by how the worker was earned, not by where the
  // player already has workers.
  if (!recruitMode.legalIslands.includes(islandId)) {
    if (recruitMode.source === 'bridge') {
      alert(`This worker came from a water reward on the bridge you just built, so it must go `
        + `on ${recruitMode.bridgeIslands.join(' or ')} — the two islands that bridge connects.`);
    } else {
      alert(`Recruited workers are placed on a start island. Pick `
        + `${getRecruitTargets(gameState).join(' or ') || 'a start island'}.`);
    }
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
    || currentRecruitTargets().length === 0;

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
        source: recruitMode.source,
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
 * `bonusFlag` (optional) is the turnState flag that paid for this Move 3 — now
 * only ever 'pendingLuckyFishAction', since R4 deleted the reward tiles and B8
 * added Move 3 to what a Lucky Fish may buy. When set, the confirmed move
 * restores `mainActionDone` and does NOT end the turn.
 */
function startMove3Mode(bonusFlag = null) {
  move3Mode = {
    bonusFlag,
    used: 0,              // movements already APPLIED to the board
    spent: 0,             // coins paid in tolls so far
    sourceIslandId: null,
    sources: {},          // islandId -> workers available to move
    destinations: {},     // islandId -> { path, cost, tollOwner }
    blocked: {},          // islandId -> { cost, reason }
    // A Move 3 bought with a Lucky Fish must not consume the turn's own main
    // action, so the flag as it stood on entry is restored after each movement.
    mainActionBefore: !!(gameState.turnState && gameState.turnState.mainActionDone),
  };
  currentActionMode = 'move3';
  actionModeData = {};
  refreshMove3Mode();
}

/**
 * Does `playerId` own at least one bridge on this connection?
 *
 * B10 lets up to 3 bridges share a connection, and §5.3 says a mover uses their
 * OWN bridge where they have one — so the question is never "who owns the
 * bridge here", it is "do I have one here". Getting this wrong on a doubled
 * connection would quote a toll the engine does not charge.
 */
function playerOwnsBridgeOn(gameState, connectionId, playerId) {
  return gameState.bridges.some(b => b.connectionId === connectionId && b.ownerId === playerId);
}

/** The first bridge on a connection NOT owned by `playerId`, or null. */
function findOpponentBridgeOn(gameState, connectionId, playerId) {
  return gameState.bridges.find(b => b.connectionId === connectionId && b.ownerId !== playerId)
    || null;
}

/**
 * Adjacency over the mover's OWN bridges only: islandId -> [neighbourId, ...].
 * This is the graph a single free movement travels through.
 */
function ownBridgeAdjacency(gameState, playerId) {
  const adjacency = {};

  for (const conn of gameState.board.connections) {
    if (!playerOwnsBridgeOn(gameState, conn.id, playerId)) continue;
    if (!adjacency[conn.from]) adjacency[conn.from] = [];
    if (!adjacency[conn.to]) adjacency[conn.to] = [];
    adjacency[conn.from].push(conn.to);
    adjacency[conn.to].push(conn.from);
  }

  return adjacency;
}

/**
 * Where ONE movement from `sourceIslandId` may legally end (R3, §5.3).
 *
 * This replaced a Dijkstra, and the reason matters. Under the old model a
 * movement was any cheapest path through the whole bridge network, tolls
 * summed — so the UI happily offered a 3-coin, four-bridge journey as a single
 * move. That is not the rule. A movement is now exactly one of two shapes:
 *
 *   (a) a run through the mover's OWN connected bridge network, any length,
 *       costing NOTHING. The whole own-bridge component containing the source
 *       is one movement away.
 *   (b) a single hop across ONE bridge owned by SOMEONE ELSE, costing 1 coin
 *       paid to that bridge's owner. The path is exactly [source, neighbour] —
 *       you arrive on the far island and the movement is over.
 *
 * Nothing else is reachable in one movement. A journey own-run → rival bridge →
 * own-run is three movements and uses the whole Move 3 action.
 *
 * Free beats paid: if a neighbour is in the own-bridge component it is offered
 * at cost 0 even when a rival bridge also spans that connection, because the
 * mover would simply walk their own bridge (§5.3, and B10's parallel bridges).
 *
 * Returns { islandId: { path, cost, tollTo } }, tollTo being the player id the
 * coin goes to (null when free). This is what the engine's move3() will accept,
 * so the preview, the toll quote and the queue panel cannot drift from it.
 */
function findMovementDestinations(gameState, playerId, sourceIslandId) {
  const destinations = {};

  // (a) --- the mover's own-bridge connected component, cost 0 ---------------
  const adjacency = ownBridgeAdjacency(gameState, playerId);
  const prev = {};
  const seen = {};
  const queue = [sourceIslandId];
  seen[sourceIslandId] = true;

  while (queue.length > 0) {
    const current = queue.shift();
    for (const next of (adjacency[current] || [])) {
      if (seen[next]) continue;
      seen[next] = true;
      prev[next] = current;
      queue.push(next);
    }
  }

  for (const id in seen) {
    if (id === sourceIslandId) continue;
    const path = reconstructPath(prev, sourceIslandId, id);
    if (!path) continue;
    destinations[id] = { path, cost: 0, tollTo: null };
  }

  // (b) --- exactly one opponent bridge away from the SOURCE, cost 1 ---------
  // Deliberately from the source only, not from anywhere in the component: a
  // rival crossing that starts elsewhere in your network is a second movement.
  for (const conn of gameState.board.connections) {
    let neighbour = null;
    if (conn.from === sourceIslandId) neighbour = conn.to;
    else if (conn.to === sourceIslandId) neighbour = conn.from;
    if (neighbour === null) continue;

    // Already free through our own network — never quote a toll for it
    if (destinations[neighbour]) continue;
    if (playerOwnsBridgeOn(gameState, conn.id, playerId)) continue;

    const opponentBridge = findOpponentBridgeOn(gameState, conn.id, playerId);
    if (!opponentBridge) continue;   // no bridge here at all: not reachable

    destinations[neighbour] = {
      path: [sourceIslandId, neighbour],
      cost: 1,
      tollTo: opponentBridge.ownerId,
    };
  }

  return destinations;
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

function refreshMove3Mode() {
  if (!move3Mode) return;

  const player = gameState.players[gameState.currentPlayerIndex];

  // Every movement is applied the moment it is chosen, so the board is the
  // single source of truth here — there is no queue to project forward.
  move3Mode.sources = {};
  if (move3Mode.used < MOVE3_MAX) {
    for (const id in gameState.islands) {
      const mine = gameState.islands[id].workers[player.id] || 0;
      if (mine > 0) move3Mode.sources[id] = mine;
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
    const candidates = findMovementDestinations(gameState, player.id, source);

    for (const id in candidates) {
      const { path, cost, tollTo } = candidates[id];

      const cap = getIslandWorkerCap(gameState, id);
      if (cap !== null && countAllWorkersOnIsland(gameState.islands[id]) + 1 > cap) {
        // A worker may PASS THROUGH a full island but may not stop on one, and
        // this island is the end of the movement.
        move3Mode.blocked[id] = { cost, reason: 'full', cap };
        continue;
      }

      if (cost > player.coins) {
        move3Mode.blocked[id] = { cost, reason: 'coins', cap };
        continue;
      }

      const tollOwner = tollTo !== null && gameState.players[tollTo]
        ? gameState.players[tollTo].name
        : null;
      move3Mode.destinations[id] = { path, cost, tollOwner };
    }
  }

  const used = move3Mode.used;
  const bonusPrefix = move3Mode.bonusFlag ? `${describeEntitlement(move3Mode.bonusFlag)} — ` : '';
  let message;
  if (move3Mode.sourceIslandId) {
    message = `Move ${used + 1} of ${MOVE3_MAX} — moving from ${move3Mode.sourceIslandId}. `
      + 'Free anywhere in your own bridge network, 1 coin for one hop across a rival bridge. '
      + `Click ${move3Mode.sourceIslandId} again to pick a different worker.`;
  } else if (used >= MOVE3_MAX) {
    message = `Move ${MOVE3_MAX} of ${MOVE3_MAX} — all moves used.`;
  } else {
    message = `Move ${used + 1} of ${MOVE3_MAX} — click an island where you have a worker.`;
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
    if (move3Mode.used >= MOVE3_MAX) {
      alert(`All ${MOVE3_MAX} moves are used. Press Done to finish.`);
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
      alert(`Crossing to ${islandId} costs ${blocked.cost} coin(s) in tolls and you have `
        + `${gameState.players[gameState.currentPlayerIndex].coins}.`);
    } else {
      // R3: spell out the rule, because "not reachable" is misleading here —
      // the island may well be reachable, just not in ONE movement.
      alert(`${islandId} is not one movement from ${move3Mode.sourceIslandId}.\n\n`
        + 'One movement is either a run through your OWN connected bridges (any length, free), '
        + 'or a single hop across ONE rival bridge (1 coin). Going through rival territory and '
        + 'out the other side costs a separate movement for each leg — queue them one at a time.');
    }
    return;
  }

  // Apply it straight away. Each movement is its own engine call, which is
  // exactly what the rules describe — a movement is complete when the worker
  // arrives, and its toll is paid there and then. Nothing is held back for a
  // confirm step, so the board always shows the true position.
  applyMove3Movement(destination);
}

/**
 * Move one worker now: snapshot for undo, hand the single movement to the
 * engine, then either carry on or close the action when the third one lands.
 */
function applyMove3Movement(destination) {
  const bonusFlag = move3Mode.bonusFlag;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    move3(gameState, [{ path: destination.path.slice() }]);
  } catch (e) {
    console.error('[applyMove3Movement] move3 failed:', e.message);
    undoStack.pop();
    isProcessing = false;
    alert(e.message);
    refreshMove3Mode();
    return;
  }
  isProcessing = false;

  // move3() sets mainActionDone on every call. For a Move 3 bought with a Lucky
  // Fish (B8) the turn's own main action has to survive all three movements.
  if (bonusFlag) {
    gameState.turnState.mainActionDone = move3Mode.mainActionBefore;
    clearEntitlement(bonusFlag);
  }

  move3Mode.used += 1;
  move3Mode.spent += destination.cost || 0;
  move3Mode.sourceIslandId = null;

  if (move3Mode.used >= MOVE3_MAX) {
    finishMove3();
    return;
  }

  refreshMove3Mode();
}

/**
 * Leave Move 3. Nothing is applied here — the movements already are — so this
 * only closes the mode. Like the bridge dialog it does NOT end the turn: the
 * side action is still to come if the player wants it (§4).
 */
function finishMove3() {
  if (!move3Mode) return;

  clearMove3Mode();
  updateGameDisplay(gameState);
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
        used: move3Mode.used,
        spent: move3Mode.spent,
        sourceIslandId: move3Mode.sourceIslandId,
        sources: move3Mode.sources,
        destinations: move3Mode.destinations,
        blocked: move3Mode.blocked,
      })
    : '{}';
}

function completeActionMode() {
  if (!currentActionMode) return;

  isProcessing = true;

  // An action taken on an entitlement (a Lucky Fish extra action — R4 removed
  // the reward tiles, so that is the only one left) is EXTRA: the engine's
  // buildX() sets mainActionDone regardless, so the flag is captured here and
  // put back once the action has landed.
  const bonusFlag = actionModeData.bonusFlag || null;
  const mainActionBefore = !!(gameState.turnState && gameState.turnState.mainActionDone);

  // Set once the action has succeeded, so the recruit chase runs OUTSIDE the
  // try/catch — a throw from recruit mode must never roll back a landed action.
  let recruitAfter = false;

  // A festival's scoring breakdown, shown once the action has landed
  let festivalResult = null;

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
    const actionResult = executeAction(gameState, action);
    if (action.type === 'festival') {
      festivalResult = actionResult;
    }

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
        // The dialog is oriented by the player, not by the board data: the
        // island they clicked FIRST is always the left-hand side. `connection`
        // stores its two ends in the board's own order, which has nothing to do
        // with which end the player started from, so building the bridge
        // "backwards" used to swap the two sides under them.
        const clicked = actionModeData.fromIslandId;
        const fromIslandId = (clicked === connection.from || clicked === connection.to)
          ? clicked
          : connection.from;
        const toIslandId = fromIslandId === connection.from ? connection.to : connection.from;

        bridgeMovementMode = {
          connectionId: connection.id,
          fromIslandId,
          toIslandId,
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

      // R7/R8 — a medium island's pagoda tile can award "recruit 2 workers",
      // which the engine records as pendingStartIslandRecruit. Placed below,
      // once isProcessing has been cleared.
      recruitAfter = true;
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
    recruitAfter = false;
  } finally {
    isProcessing = false;
  }

  // A festival pays four different ways at once (§6) — show the arithmetic
  // before the player moves on. It never grants a recruit, so the two
  // follow-ups below can never collide.
  if (festivalResult) {
    showFestivalScoreModal(festivalResult, () => updateGameDisplay(gameState));
  }

  if (recruitAfter) applyPendingRecruits();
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
 * Hook for the recruit flows (Crow, Private Goal, medium-island pagoda reward,
 * water-reward workers) and for browser-driven tests: recruit mode has no
 * button of its own, so it needs a callable entry point.
 *
 * `getRecruitTargets` and `findMovementDestinations` are exposed because they
 * encode rules (R7 "start islands only", R3 "one movement = own run OR one
 * rival hop") that tests need to assert against directly.
 */
if (typeof window !== 'undefined') {
  window.fireflyUI = {
    startRecruitMode,
    getRecruitTargets: () => getRecruitTargets(gameState),
    getBridgeRecruitTargets: (islands) => getBridgeRecruitTargets(gameState, islands),
    getMovementDestinations: (playerId, sourceIslandId) =>
      findMovementDestinations(gameState, playerId, sourceIslandId),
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
