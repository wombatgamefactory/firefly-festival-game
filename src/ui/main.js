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
  claimRaceGoal,
  isRaceMode,
  getRaceGoalClaimBlock,
  completePrivateGoal,
  spendLuckyFish,
  prosperity,
  autoPlaceOwedRecruits,
  getWinners,
} from '../engine/game.js';
import { trackGameStart, trackGameEnd, installAbandonTracking } from './analytics.js';
import { PROSPERITY, LUCKY_FISH_COSTS } from '../engine/rules.js';
import {
  getIslandWorkerCap,
  countAllWorkersOnIsland,
  islandHasRoomForWorker,
  findMovementDestinations,
} from '../engine/movement.js';
import { getIslandName } from '../engine/boards.js';
import { renderSetupScreen } from './setup.js';
import {
  showFestivalScoreModal,
  renderGameScreen,
  updateGameDisplay,
  renderEndScreen,
  setActionModeInfo,
  getActionModeInfo,
  setUndoAvailable,
  pendingEntitlementFor,
  describeEntitlement,
  getBridgeIslandReason,
  getFestivalBlockReason,
  getPagodaBlockReason,
  nextLuckyFishForPlayer,
} from './board-render.js';
import { decideAction as getRandomAction } from '../bots/randomBot.js';
import { decideAction as getHeuristicAction } from '../bots/heuristicBot.js';
import {
  installErrorCapture,
  registerStateProvider,
  recordAction,
  recordEvent,
} from './bug-report-capture.js';
import { mountBugReporter } from './bug-report-ui.js';

let gameState = null;

// Snapshots of gameState taken before each action of the CURRENT turn. End Turn
// is the commit point: clearUndoStack() empties this in finishTurn(), so Undo
// can never reach back past the start of the turn being played, into a rival's
// turn, or into information the current player should not be able to re-see.
let undoStack = [];
let isProcessing = false;
let currentActionMode = null;
let actionModeData = {};
let bridgeMovementMode = null;
let move3Mode = null;
let recruitMode = null;

// Move 3 lets a player move at most three workers per action
const MOVE3_MAX = 3;

// ---------------------------------------------------------------------------
// Bug-report logging
//
// The single most useful thing in a bug report is the list of what the player
// did in the ten seconds before the problem, so every action the engine applies
// is written down here. Both helpers swallow everything: the capture module
// already promises never to throw, and this is the belt to that pair of braces.
// A logging failure must never cost anybody a turn, so a broken log is simply a
// quieter report rather than a dead game.
// ---------------------------------------------------------------------------

/** The player whose choice is being recorded — always the one on turn. */
function actingPlayer() {
  if (!gameState || !gameState.players) return null;
  return gameState.players[gameState.currentPlayerIndex] || null;
}

/** Record one action against the player on turn. Never throws. */
function logAction(type, detail, player = actingPlayer()) {
  try {
    recordAction({
      type,
      playerId: player ? player.id : null,
      playerName: player ? player.name : null,
      turnCount: gameState ? gameState.turnCount : null,
      detail,
    });
  } catch (e) {
    // Deliberately silent — see the note above.
  }
}

/** A one-line name for a UI action, for the event log's message field. */
function describeAction(action) {
  if (!action) return '(no action)';
  if (typeof action === 'string') return action;
  const parts = [String(action.type)];
  if (action.islandId) parts.push(`island ${action.islandId}`);
  if (action.startingLocation) parts.push('starting location');
  return parts.join(' · ');
}

/** Record one event line ('error' | 'warn' | 'info' | 'ui'). Never throws. */
function logEvent(kind, message, detail) {
  try {
    recordEvent(kind, message, detail);
  } catch (e) {
    // Deliberately silent — see the note above.
  }
}

async function main() {
  const app = document.getElementById('app');

  // Show setup screen
  renderSetupScreen(app, onGameStart);

  // Start listening before anything else can go wrong, so a failure during the
  // very first render still lands in the event log.
  installErrorCapture();
  installAbandonTracking(() => gameState);

  // A CLOSURE, not a snapshot: every one of these bindings is reassigned as the
  // player clicks, and the report has to see them as they are at capture time.
  registerStateProvider(() => ({
    gameState,
    currentActionMode,
    actionModeData,
    bridgeMovementMode,
    move3Mode,
    recruitMode,
    isProcessing,
    undoStackDepth: undoStack.length,
  }));

  // Mounted on <body>, NOT on #app: updateGameDisplay() rewrites #app.innerHTML
  // on every refresh and would delete the button mid-game. Mounting here also
  // means the reporter is available on the setup screen and the end screen,
  // which is where two of the more awkward bugs have been seen.
  mountBugReporter(document.body);
}

function onGameStart(playerConfigs, options = {}) {
  // Create game — null board means "pick it from the player count"; the options
  // bag carries the setup-screen toggles.
  gameState = createGame(playerConfigs, null, options);
  clearUndoStack();

  // The seat layout and the board are the two things a report cannot be read
  // without — a bug that only bites at five players, or only on the large map,
  // is invisible unless the log says which game this was. The water-reward
  // toggle joins them: with it on, the rewards are no longer where the printed
  // board says, so a report about the wrong reward is unreadable without it.
  logAction('gameStart', {
    board: gameState.board ? gameState.board.name : null,
    randomiseWaterRewards: !!options.randomiseWaterRewards,
    // classic or race: the goals on the board are different pieces, so a report
    // about a goal is unreadable without it.
    goalMode: gameState.goalMode || 'classic',
    raceGoals: isRaceMode(gameState)
      ? gameState.raceGoals.map(card => ({ id: card.id, name: card.name }))
      : undefined,
    playerCount: gameState.players.length,
    players: gameState.players.map(p => ({
      id: p.id,
      name: p.name,
      isHuman: !!p.isHuman,
      color: p.color,
      aiDifficulty: p.aiDifficulty ?? null,
    })),
  });

  trackGameStart(gameState);

  // Render game screen
  const app = document.getElementById('app');
  renderGameScreen(app, gameState, onPlayerAction, onUndo);

  updateGameDisplay(gameState, app);

  // Start AI loop if needed
  autoPlayGame();
}

/**
 * How many illegal proposals in a row from one bot before its turn is taken off
 * it. A refused action leaves the game state untouched, so a bot that proposes
 * the same illegal move deterministically - which the heuristic bot does, being
 * deterministic by design - would propose it again forever and hang the game
 * with no way out for the human (bug ffbug-20260801-164532-w780: a fish-bought
 * Prosperity, refused once every 800ms until the tab was closed).
 *
 * Above 1 because a refusal can also be a one-off: a bot's second choice may
 * well be legal where its first was not. Ending the turn is the safe floor -
 * a bot that forfeits a turn costs the game one turn of quality, where a bot
 * that spins costs the whole game.
 */
const MAX_AI_FAILURES_PER_TURN = 3;

async function autoPlayGame() {
  // Reset on every applied action, so this counts CONSECUTIVE refusals rather
  // than refusals over the game - a bot that fails, recovers and fails again
  // ten turns later is not stuck.
  let consecutiveFailures = 0;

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

        // R7/R12 — a recruit is owed as a turnState flag for the player to place,
        // and endTurn() wipes anything still outstanding. A bot has nobody to
        // prompt, so the engine picks for it; without this a bot that builds on a
        // medium island (or bridges over a `W` tile) silently forfeits the
        // workers it just earned.
        const recruited = autoPlaceOwedRecruits(gameState);
        if (recruited.length > 0) {
          logAction('recruit', { islandIds: recruited, via: 'ai' }, currentPlayer);
        }

        updateGameDisplay(gameState);
        // A rival's festival can swing 25 points; hold the bot loop until the
        // player has read the breakdown and pressed OK. With every seat on AI
        // there is nobody to press it, so the modal would just stall a game
        // meant to run itself — the breakdown is still in the action log.
        // A fish-bought festival (§7.4) swings just as many points as a plain
        // one, and executeAction() passes its breakdown straight back up.
        const wasFestival = decision.type === 'festival'
          || (decision.type === 'luckyFish' && decision.extraMainAction === 'festival');
        if (wasFestival && result && hasHumanPlayer()) {
          await showFestivalResult(result);
        }

        consecutiveFailures = 0;
      } catch (e) {
        // A bot proposing an illegal action means the bot and the engine
        // disagree about the rules, which is a real bug and not just noise —
        // the decision is logged alongside the message so it can be replayed.
        consecutiveFailures++;
        logEvent('error', `AI action failed: ${e.message}`, {
          player: currentPlayer.name,
          playerId: currentPlayer.id,
          decision,
          consecutiveFailures,
        });
        console.error('AI action failed:', e.message);

        // Nothing was applied, so the next pass round the loop asks the same
        // bot the same question about the same state. Take the turn off it
        // rather than ask again forever.
        if (consecutiveFailures >= MAX_AI_FAILURES_PER_TURN) {
          logEvent('error',
            `AI stuck after ${consecutiveFailures} refused actions - ending its turn`,
            { player: currentPlayer.name, playerId: currentPlayer.id, decision });
          endBotTurn(currentPlayer, 'stuck');
          consecutiveFailures = 0;
        }
      }
    } else {
      endBotTurn(currentPlayer, decision ? 'bot passed' : 'no decision');
      consecutiveFailures = 0;
    }

    isProcessing = false;
  }
}

/**
 * Close out a bot's turn and settle the board afterwards. Shared by the two
 * ways a bot turn ends — it passed, or it was taken off it for being stuck —
 * so the end-game check can never be skipped on one path and not the other.
 */
function endBotTurn(currentPlayer, reason) {
  logAction('endTurn', { via: 'ai', reason }, currentPlayer);
  endTurn(gameState);
  checkEndGame(gameState);
  updateGameDisplay(gameState);

  if (gameState.gameOver) {
    showEndScreen();
  }
}

/**
 * Apply an action to the game state and pass back whatever the engine reported.
 * Only holdFestival() returns anything today — its scoring breakdown, which the
 * caller shows in the festival modal.
 */
function executeAction(gameState, action) {
  // Captured BEFORE the engine runs. Human and AI actions both come through
  // here, so this is the one choke point where every applied action can be
  // logged, and the actor has to be read first: holdFestival() calls
  // checkEndGame(), which can flip the game over underneath us.
  const actor = actingPlayer();

  // `result` replaces what used to be an early `return holdFestival(...)`, so
  // the festival's own log line can carry the scoring headline. The value
  // handed back is unchanged: the breakdown for a festival, null for the rest.
  let result = null;

  switch (action.type) {
    case 'bridge':
      buildBridge(gameState, action.connectionId, action.workerMovements || [], action.cells || []);
      logAction('bridge', {
        connectionId: action.connectionId,
        cellCount: (action.cells || []).length,
        workerMovements: action.workerMovements,
      }, actor);
      break;

    case 'pagoda':
      buildPagoda(gameState, action.islandId);
      logAction('pagoda', { islandId: action.islandId }, actor);
      break;

    case 'festival':
      result = holdFestival(gameState, action.islandId);
      logAction('festival', {
        islandId: action.islandId,
        // §6 pays four ways at once; these are the numbers the whole breakdown
        // is derived from, so they are enough to check the arithmetic against.
        pagodaHeight: result ? result.pagodaHeight : null,
        bridgeCount: result ? result.bridgeCount : null,
        callerVP: festivalCallerVP(result),
        sorinRemaining: result ? result.sorinRemaining : null,
      }, actor);
      break;

    case 'move3':
      if (action.movements) {
        move3(gameState, action.movements);
        logAction('move3', { movements: action.movements }, actor);
      }
      break;

    case 'completePublicGoal':
      completePublicGoal(gameState, action.stackIndex);
      logAction('completePublicGoal', { stackIndex: action.stackIndex }, actor);
      break;

    // Race mode (the bots' and the human's claim both arrive here or in
    // handleClaimRaceGoal). The engine takes the worker from the supply, or from
    // `fromIslandId` when the supply is empty.
    case 'claimRaceGoal': {
      const card = (gameState.raceGoals || [])[action.goalIndex];
      const claim = claimRaceGoal(gameState, action.goalIndex, action.fromIslandId ?? null);
      logAction('claimRaceGoal', {
        goalIndex: action.goalIndex,
        goalId: card ? card.id : null,
        goalName: card ? card.name : null,
        fromIslandId: action.fromIslandId ?? null,
        vp: claim ? claim.vp : null,
        space: claim ? claim.space : null,
      }, actor);
      break;
    }

    case 'completePrivateGoal':
      completePrivateGoal(gameState, action.goalIndex);
      logAction('completePrivateGoal', { goalIndex: action.goalIndex }, actor);
      break;

    // Prosperity (§5.5, BAL-19) — the main action that just pays. Shared by the
    // bot route and the human button (handleProsperity), so a report reads the
    // same either way.
    //
    // The purse before and after is logged, because the question this rule is
    // measured on is whether the player taking it was actually stuck.
    case 'prosperity': {
      const coinsBefore = actor ? actor.coins : null;
      prosperity(gameState);
      logAction('prosperity', {
        coinsGained: PROSPERITY.coins,
        coinsBefore,
        coinsAfter: actor ? actor.coins : null,
      }, actor);
      break;
    }

    // Spend a Lucky Fish (§7.4, R1/B8) — one side action that buys one extra main
    // action, applied here as a single indivisible step.
    //
    // It has to be indivisible. spendLuckyFish() pays the coins and the fish and
    // records `pendingLuckyFishAction`, but performing the extra action is the
    // caller's job and NOTHING in the engine ever clears that flag —
    // canTakeMainAction() honours it for as long as it stands, so a caller that
    // paid and walked away would be handed an unlimited supply of that action for
    // the rest of the turn. The human flow closes it in completeActionMode(); this
    // is the same close, minus the modes: perform the bought action, hand back the
    // main action the player has not spent yet, clear the flag.
    case 'luckyFish': {
      const extra = action.extraAction;
      const extraType = action.extraMainAction || (extra && extra.type);

      // Refuse BEFORE the fish is paid for. A fish spent on nothing is 3-7 coins
      // and a Palace slot gone for good (R1 — the price ratchets up).
      if (!extra || !extraType || extra.type !== extraType) {
        throw new Error('A Lucky Fish must arrive with the extra main action it is buying');
      }

      spendLuckyFish(gameState, extraType);
      logAction('luckyFish', {
        extraAction: extraType,
        fishPlaced: actor ? actor.fishPlaced : null,
        coinsAfter: actor ? actor.coins : null,
      }, actor);

      const mainActionBefore = !!(gameState.turnState && gameState.turnState.mainActionDone);
      result = executeAction(gameState, extra);
      gameState.turnState.mainActionDone = mainActionBefore;
      gameState.turnState.pendingLuckyFishAction = null;
      break;
    }

    default:
      throw new Error(`Unknown action type: ${action.type}`);
  }

  return result;
}

/** True while at least one seat is a person who could read a modal. */
function hasHumanPlayer() {
  return !!(gameState && gameState.players && gameState.players.some(p => p.isHuman));
}

/** The VP the festival's caller took from it, or null if the breakdown is odd. */
function festivalCallerVP(result) {
  if (!result || !Array.isArray(result.players)) return null;
  const row = result.players.find(entry => entry.id === result.callerId);
  return row && typeof row.totalVP === 'number' ? row.totalVP : null;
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
  // Handle both string action type and full action object
  let action = typeof actionOrType === 'string'
    ? { type: actionOrType }
    : actionOrType;

  if (isProcessing || gameState.gameOver) {
    // The commonest form of "I clicked and nothing happened": a click that
    // arrived while a bot was mid-turn, or after the game had already ended.
    // Silent by design, and invisible in a report unless it is written down.
    logEvent('ui', `Click ignored: ${describeAction(action)}`, {
      isProcessing,
      gameOver: !!gameState.gameOver,
    });
    return;
  }

  // End Turn — always available, cancels any active action mode first.
  //
  // Only an unused MAIN action asks for confirmation. Skipping the side action
  // is a normal, deliberate play and needs no reminder: pressing End Turn is
  // the player saying they are done.
  if (action.type === 'endTurn') {
    if (!gameState.players[gameState.currentPlayerIndex].isHuman) {
      logEvent('ui', 'End Turn ignored - it is not a human player’s turn', {
        currentPlayerIndex: gameState.currentPlayerIndex,
      });
      return; // Not your turn to end
    }
    if (!gameState.turnState || !gameState.turnState.mainActionDone) {
      if (!confirm('You have not taken your main action. End turn anyway?')) {
        logEvent('ui', 'End Turn cancelled at the unused-main-action prompt', null);
        return;
      }
    }
    finishTurn();
    return;
  }

  // ---- Goal Zone / side-action panel buttons -----------------------------
  // Each of these arrives from a panel button rather than from an island click,
  // so they are handled before the action-mode machinery below.

  if (action.type === 'cancelMode') {
    if (currentActionMode) {
      logAction('cancelAction', { mode: currentActionMode });
    }
    cancelSimpleMode();
    return;
  }

  // A bridge route the player cannot build, clicked anyway. The renderer shows
  // these deliberately (a hidden marker reads as a dead board), so the refusal
  // is explained here and recorded — an alert nobody wrote down is exactly the
  // "I saw an error and then got stuck" report with the error missing.
  if (action.type === 'bridgeRouteRefused') {
    logEvent('ui', `Bridge route refused from ${action.fromIslandId}: ${action.reason}`, {
      fromIslandId: action.fromIslandId,
      destination: action.destination,
    });
    alert(`You cannot build this bridge yet.\n\n${action.reason}\n\n`
      + 'Press Cancel to choose a different action.');
    return;
  }

  if (action.type === 'claimPublicGoal') {
    handleClaimPublicGoal(action.stackIndex);
    return;
  }

  if (action.type === 'claimRaceGoal') {
    handleClaimRaceGoal(action.goalIndex, action.fromIslandId ?? null);
    return;
  }

  // Race mode, empty supply: the card is chosen, the island the paying worker
  // leaves is still to pick. Re-renders the panel in its island-choice state.
  if (action.type === 'chooseRaceGoal') {
    handleChooseRaceGoal(action.goalIndex);
    return;
  }

  if (action.type === 'cancelRaceIslandChoice') {
    actionModeData = {};
    storeActionModeData();
    updateGameDisplay(gameState);
    return;
  }

  if (action.type === 'claimPrivateGoal') {
    handleClaimPrivateGoal(action.goalIndex);
    return;
  }

  if (action.type === 'fishChoose') {
    handleFishChoose(action.extraAction);
    return;
  }


  // Recruit mode (a pagoda tile's `recruit` reward that overflows its island).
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
        // §5.1 — refuse an island with no buildable route BEFORE committing to
        // it, the same way pagoda and festival refuse an island below. Picking a
        // dead island used to leave the player staring at markers that all said
        // no when clicked, with the mode still open around them.
        const blocked = getBridgeIslandReason(
          gameState, action.islandId, gameState.currentPlayerIndex);
        if (blocked) {
          logEvent('ui', `Bridge refused from ${action.islandId}: ${blocked}`, {
            islandId: action.islandId,
            playerId: gameState.currentPlayerIndex,
          });
          alert(`You cannot start a bridge from ${getIslandName(action.islandId)}.\n\n${blocked}`);
          return;
        }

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
      // fish) are driven from their panel, so an island click means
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
          // "I couldn't build there" — recorded with the rule sentence the
          // player was shown, so the report answers the complaint directly.
          logEvent('ui', `Pagoda refused on ${action.islandId}: ${blocked}`, {
            islandId: action.islandId,
            playerId: gameState.currentPlayerIndex,
          });
          alert(`You cannot build a pagoda on ${action.islandId}.\n\n${blocked}`);
          return;
        }
      }

      // B1/B2 — minimum pagoda height and bridges-touching-the-island
      if (currentActionMode === 'festival') {
        const blocked = getFestivalBlockReason(
          gameState, action.islandId, gameState.currentPlayerIndex);
        if (blocked) {
          // The first of the two standing complaints. The reason string is the
          // whole answer, so it goes in the log verbatim.
          logEvent('ui', `Festival refused on ${action.islandId}: ${blocked}`, {
            islandId: action.islandId,
            playerId: gameState.currentPlayerIndex,
          });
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
        // The second standing complaint. There is no connection in the board
        // data along the line the player picked, so name the line: nine times
        // out of ten the edge cell they clicked points at open water.
        logEvent('ui', `Bridge refused: no connection from ${fromIslandId} along this line`, {
          fromIslandId,
          startingLocation,
        });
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
      logEvent('warn', 'bridgeMovementAdjust arrived with no bridgeMovementMode active', {
        currentActionMode,
        direction: action.direction,
      });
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

    // The island worker cap (§5.3) applies to THIS movement exactly as it does
    // to a Move 3: the dialog used to check only that the sending island still
    // had a worker, so a bridge to a small island let the player walk 5, 6, any
    // number of workers onto a 4-space island. The cap counts every player's
    // workers, and the movements are previews until Confirm, so the pending net
    // change has to be handed to the check as well.
    const netFromTo = bridgeMovementMode.fromToCount - bridgeMovementMode.toFromCount;

    if (direction === 'fromTo') {
      // Moving from left to right (reducing FROM, increasing TO)
      // Current FROM count = baseFromWorkers - fromToCount + toFromCount
      const currentFromWorkers = baseFromWorkers - bridgeMovementMode.fromToCount + bridgeMovementMode.toFromCount;
      if (currentFromWorkers <= 0) return;

      if (!islandHasRoomForWorker(gameState, bridgeMovementMode.toIslandId, netFromTo)) {
        reportBridgeMovementFull(bridgeMovementMode.toIslandId, netFromTo);
        return;
      }

      bridgeMovementMode.fromToCount += delta;
      storeBridgeMovementData();
      updateGameDisplay(gameState);
    } else if (direction === 'toFrom') {
      // Moving from right to left (reducing TO, increasing FROM)
      // Current TO count = baseToWorkers + fromToCount - toFromCount
      const currentToWorkers = baseToWorkers + bridgeMovementMode.fromToCount - bridgeMovementMode.toFromCount;
      if (currentToWorkers <= 0) return;

      if (!islandHasRoomForWorker(gameState, bridgeMovementMode.fromIslandId, -netFromTo)) {
        reportBridgeMovementFull(bridgeMovementMode.fromIslandId, -netFromTo);
        return;
      }

      bridgeMovementMode.toFromCount += delta;
      storeBridgeMovementData();
      updateGameDisplay(gameState);
    }
    return;
  }

  // Handle bridge movement confirmation
  if (action.type === 'bridgeMovementConfirm') {
    if (!bridgeMovementMode) {
      logEvent('warn', 'bridgeMovementConfirm arrived with no bridgeMovementMode active', {
        currentActionMode,
      });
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
    // Workers are moved here rather than by the engine, so this is the only
    // place the movement can be recorded — without it a report shows workers
    // that teleported after the bridge went in.
    logAction('bridgeWorkerMove', {
      connectionId: bridgeMovementMode.connectionId,
      fromIslandId,
      toIslandId,
      fromToCount: bridgeMovementMode.fromToCount,
      toFromCount: bridgeMovementMode.toFromCount,
    }, player);

    bridgeMovementMode = null;
    currentActionMode = null;
    actionModeData = {};
    setActionModeInfo(null);

    applyPendingRecruits(() => updateGameDisplay(gameState));
    return;
  }

  // Switching action while a mode is open.
  //
  // None of these modes has committed anything yet — bridge, pagoda and
  // festival hold at most a partial selection, and the four panel modes commit
  // nothing until a panel button is pressed — so a click on another action
  // button switches to it, and a click on the button that is already lit toggles
  // the mode off. Both used to be swallowed for bridge / pagoda / festival,
  // which is how a player who picked an island they could not build on ended up
  // with no way back to the action list.
  //
  // Move 3 is deliberately NOT here: it applies each movement as it is made, so
  // it owns its own exit (the panel's Done / Cancel button).
  const CANCELLABLE_MODES = ['bridge', 'pagoda', 'festival',
    'publicGoal', 'privateGoal', 'fish'];
  const ACTION_BUTTONS = ['bridge', 'pagoda', 'move3', 'festival', 'prosperity',
    'publicGoal', 'privateGoal', 'fish'];
  if (currentActionMode
      && CANCELLABLE_MODES.includes(currentActionMode)
      && ACTION_BUTTONS.includes(action.type)) {
    const switchingTo = action.type === currentActionMode ? null : action.type;
    logAction('cancelAction', { mode: currentActionMode, switchingTo });
    cancelSimpleMode();
    if (!switchingTo) return; // Pressed the lit button: they wanted out, not in.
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

      // BAL-29: a SIDE action, but unlike the other three there is nothing to
      // select, so it applies immediately rather than opening a panel.
      case 'prosperity':
        handleProsperity();
        return;

      // Side actions. Each opens a panel above the board; nothing is committed
      // until a button in that panel is pressed.
      case 'publicGoal':
      case 'privateGoal':
      case 'fish':
        enterSideActionMode(action.type);
        return;

      default:
        // An action type nobody handles. Almost always a board click arriving
        // with no mode to receive it, which looks to the player like a dead
        // board rather than like a click landing nowhere.
        logEvent('ui', `Unhandled action with no active mode: ${describeAction(action)}`, {
          action: { ...action },
        });
        return;
    }
  }

  // Falling out of the bottom means a mode IS active and every handler above
  // declined the click — pressing Bridge while half-way through a pagoda, say.
  // Nothing happens on screen and nothing is said, which is precisely the
  // "I clicked X and the game ignored me" report, so it is recorded here.
  logEvent('ui', `Click swallowed by '${currentActionMode}' mode: ${describeAction(action)}`, {
    currentActionMode,
    actionModeData: { ...actionModeData },
    action: { ...action },
  });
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
  const prefix = banner ? `${banner} - ` : '';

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

/** Open one of the three side-action panels (Public / Private goal, Lucky Fish). */
function enterSideActionMode(actionType) {
  currentActionMode = actionType;
  actionModeData = {};

  const messages = {
    publicGoal: isRaceMode(gameState)
      ? 'Pick a public goal you have met - claiming puts one of your workers on the card '
        + 'and scores the next free space at once. Claimable cards are highlighted.'
      : 'Pick a public goal stack whose condition you meet - met stacks are highlighted in the Goal Zone.',
    privateGoal: 'Reveal a private goal you have met to score its VP. One goal a turn, '
      + 'public or private.',
    fish: 'Spend a fish (your next costs '
      + `${LUCKY_FISH_COSTS.join(' / ')} coins) for an extra `
      + 'Bridge / Pagoda / Move 3 / Festival action.',
  };

  setActionModeInfo(actionType, messages[actionType]);
  updateGameDisplay(gameState);
}

/**
 * Leave an action mode without committing anything. Safe for every mode that
 * has no partially-applied state — the four side-action panels, and bridge /
 * pagoda / festival, which hold nothing but a selection until the action lands.
 * (Move 3 and recruit apply as they go and have their own exits.)
 */
function cancelSimpleMode() {
  // Move 3 has already put workers on the board, so it cannot just be dropped —
  // it has to go out through its own exit, which stops here and closes the
  // mode's own state as well. A recruit is owed workers and is not cancellable
  // at all (the panel's "Skip remaining" is the way out of that one).
  if (recruitMode) return;
  if (move3Mode) {
    cancelMove3();
    return;
  }

  currentActionMode = null;
  actionModeData = {};
  // A cancelled bridge leaves `fromIslandId` in the DOM dataset the renderer
  // reads, so it has to be cleared here too or the starting-location markers
  // outlive the mode that put them there.
  storeActionModeData();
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
  if (isRaceMode(gameState)) return; // race mode has no stacks - see handleClaimRaceGoal
  if (typeof stackIndex !== 'number' || !gameState.publicGoalStacks[stackIndex]) return;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    completePublicGoal(gameState, stackIndex);
  } catch (e) {
    logEvent('error', `completePublicGoal refused: ${e.message}`, { stackIndex });
    discardUndoSnapshot();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;
  logAction('completePublicGoal', { stackIndex });

  currentActionMode = null;
  actionModeData = {};
  setActionModeInfo(null);

  applyPendingRecruits();
}

/**
 * Race mode: the player clicked a claimable race card.
 *
 * With a worker in supply the claim goes straight through. With the supply empty
 * the engine needs to know which island the paying worker leaves, so the panel
 * switches to an island list first (actionModeData.raceGoalIndex tells it which
 * card) and the claim is made from there, with `fromIslandId` set.
 */
function handleChooseRaceGoal(goalIndex) {
  const player = gameState.players[gameState.currentPlayerIndex];
  if (typeof goalIndex !== 'number' || !(gameState.raceGoals || [])[goalIndex]) return;

  const blocked = getRaceGoalClaimBlock(gameState, player.id, goalIndex);
  if (blocked) {
    logEvent('ui', `Public goal refused: ${blocked}`, { goalIndex });
    alert(blocked);
    return;
  }

  if ((player.workersInPersonalSupply || 0) > 0) {
    handleClaimRaceGoal(goalIndex, null);
    return;
  }

  actionModeData = { raceGoalIndex: goalIndex };
  storeActionModeData();
  setActionModeInfo('publicGoal',
    `Your supply is empty - choose which island the worker for ${gameState.raceGoals[goalIndex].name} leaves.`);
  updateGameDisplay(gameState);
}

function handleClaimRaceGoal(goalIndex, fromIslandId) {
  if (typeof goalIndex !== 'number' || !(gameState.raceGoals || [])[goalIndex]) return;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    claimRaceGoal(gameState, goalIndex, fromIslandId);
  } catch (e) {
    logEvent('error', `claimRaceGoal refused: ${e.message}`, { goalIndex, fromIslandId });
    discardUndoSnapshot();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;
  const card = gameState.raceGoals[goalIndex];
  const claim = card.claims[card.claims.length - 1] || {};
  logAction('claimRaceGoal', {
    goalIndex,
    goalId: card.id,
    goalName: card.name,
    fromIslandId,
    vp: claim.vp ?? null,
    space: claim.space ?? null,
  });

  currentActionMode = null;
  actionModeData = {};
  storeActionModeData();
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
 *     The OVERFLOW of a medium island's "recruit 2 workers"
 *     pagoda reward — the part that did not fit within that island's worker cap
 *     (R12). Each worker goes on EITHER START ISLAND, player's choice. A reward
 *     that fitted entirely on its own island sets nothing and prompts for
 *     nothing. (Private goals no longer recruit at all — R11.)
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
function applyPendingRecruits(onDone, options = {}) {
  const finish = typeof onDone === 'function' ? onDone : () => updateGameDisplay(gameState);
  const turnState = gameState.turnState || {};

  const bridgeRecruit = turnState.pendingBridgeRecruit;
  if (bridgeRecruit && bridgeRecruit.count > 0 && Array.isArray(bridgeRecruit.islands)) {
    const count = bridgeRecruit.count;
    const islands = bridgeRecruit.islands.slice();
    gameState.turnState.pendingBridgeRecruit = null;
    startRecruitMode(count, () => applyPendingRecruits(onDone, options), {
      source: 'bridge',
      islands,
    });
    return;
  }

  if (turnState.pendingStartIslandRecruit > 0) {
    const count = turnState.pendingStartIslandRecruit;
    gameState.turnState.pendingStartIslandRecruit = 0;
    startRecruitMode(count, () => applyPendingRecruits(onDone, options), {
      source: 'start',
      // Why these particular workers are being asked about. R12's overflow is the
      // one recruit a player can be surprised by — they built on an island and
      // expected the workers to land there — so the caller can explain it.
      note: options.startNote || null,
    });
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
    logEvent('error', `completePrivateGoal refused: ${e.message}`, { goalIndex });
    discardUndoSnapshot();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;
  logAction('completePrivateGoal', { goalIndex });

  currentActionMode = null;
  actionModeData = {};
  setActionModeInfo(null);

  updateGameDisplay(gameState);
}

// ---------------------------------------------------------------------------
// MAIN action: take coins (§5.5, BAL-19)
// ---------------------------------------------------------------------------

/**
 * Place a Lucky Fish on the Prosperity area and take PROSPERITY.coins (BAL-29).
 *
 * The rescue valve: what a player with no money and no legal build does instead
 * of sitting there. It replaced BAL-17's "bin a private goal", which could run
 * out of cards exactly when it was needed.
 *
 * BAL-29 moved it off the main action and onto the SIDE action, so the guards
 * here are the side-action slot and fish in hand. `mainActionDone` is NOT a
 * reason to refuse it — a player who has already built may still take the money.
 *
 * There is nothing to pick, so it applies at once with no mode, unlike the other
 * side actions. It confirms because it spends the turn's one side action AND a
 * fish, and the dialog names both — a player clicking for "free money" is giving
 * up a goal card and one Palace action until the next festival.
 */
function handleProsperity() {
  const player = gameState.players[gameState.currentPlayerIndex];

  if (gameState.turnState.sideActionDone) {
    logEvent('ui', 'Prosperity refused: side action already taken');
    alert('You have already taken your side action this turn.');
    return;
  }

  if ((player.fish || 0) < PROSPERITY.fishCost) {
    logEvent('ui', 'Prosperity refused: no Lucky Fish in hand');
    alert('You have no Lucky Fish left. They come back at a festival held where you have a worker.');
    return;
  }

  const fishAfter = (player.fish || 0) - PROSPERITY.fishCost;
  if (!confirm(
    `Place a Lucky Fish on the Prosperity area and take ${PROSPERITY.coins} coins?\n\n`
    + 'This is your SIDE ACTION for the turn, so you could not also claim a goal '
    + `or use the Palace. Your main action is unaffected.\n\n`
    + `You will have ${fishAfter} fish left `
    + '(they all return at a festival held where you have a worker).'
  )) {
    return;
  }

  const coinsBefore = player.coins;

  isProcessing = true;
  try {
    pushUndoSnapshot();
    prosperity(gameState);
  } catch (e) {
    logEvent('error', `prosperity refused: ${e.message}`);
    discardUndoSnapshot();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;

  logAction('prosperity', {
    coinsGained: PROSPERITY.coins,
    coinsBefore,
    coinsAfter: player.coins,
  }, player);

  updateGameDisplay(gameState);
}

// ---------------------------------------------------------------------------
// Side action: Lucky Fish, option 1 — spend one for an extra main action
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
    logEvent('ui', 'Lucky Fish refused: all three fish are already in the Palace', {
      fishPlaced: player.fishPlaced,
    });
    alert('All 3 of your fish are already in the Palace. They come back when a festival is '
      + 'held on an island where you have a worker.');
    return;
  }
  if (player.coins < next.cost) {
    logEvent('ui', `Lucky Fish refused: costs ${next.cost} coins, player has ${player.coins}`, {
      cost: next.cost,
      coins: player.coins,
      extraAction,
    });
    alert(`Your next fish costs ${next.cost} coins and you have ${player.coins}.`);
    return;
  }

  isProcessing = true;
  try {
    pushUndoSnapshot();
    spendLuckyFish(gameState, extraAction);
  } catch (e) {
    logEvent('error', `spendLuckyFish refused: ${e.message}`, { extraAction });
    discardUndoSnapshot();
    isProcessing = false;
    alert(e.message);
    updateGameDisplay(gameState);
    return;
  }
  isProcessing = false;
  // R1 — the price comes off this player's own 3/5/7 ladder, so the cost paid
  // and the rung they are now on are both worth having.
  logAction('luckyFish', {
    extraAction,
    cost: next.cost,
    fishPlaced: player.fishPlaced,
    coinsAfter: player.coins,
  }, player);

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
 * A worker owed by a `W` water reward or a pagoda tile is placed FIRST. The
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

  // Logged BEFORE endTurn(), which rebuilds turnState and moves the seat on —
  // afterwards there is no way to say whose turn this was or what they spent.
  logAction('endTurn', {
    via: 'human',
    mainActionDone: !!(gameState.turnState && gameState.turnState.mainActionDone),
    sideActionDone: !!(gameState.turnState && gameState.turnState.sideActionDone),
  });

  endTurn(gameState);
  checkEndGame(gameState);

  // THE COMMIT POINT. Everything played this turn is now final: the snapshots
  // are dropped so Undo cannot walk back into a turn that has already been
  // passed on (§ every player's information changes hands at this moment).
  clearUndoStack();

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
// Shared recruit-worker mode (R7)
//
// A recruited worker does NOT go "onto any island you occupy". Where it may go
// is determined by how it was obtained, and the two cases are disjoint:
//
//   source: 'start'  -- the part of a medium island's "recruit 2
//                       workers" pagoda reward that would not fit within that
//                       island's worker cap (R12). Legal targets: the two START
//                       islands, only. The engine has already seated whatever
//                       DID fit, so this prompt only ever asks about the excess.
//   source: 'bridge' -- a `W` water reward collected by a bridge just built.
//                       Legal targets: exactly the two islands that bridge
//                       connects, named in turnState.pendingBridgeRecruit.
//
// In both cases the shared worker cap still applies (all players counted), and
// a start island is uncapped because it carries no tile. Since R12 there is no
// recruit anywhere in the game that may exceed an island's cap.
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
 *   note    optional sentence explaining where these workers came from, shown in
 *           the panel. Used for R12's overflow, which is otherwise a surprise.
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
    note: options.note || null,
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
      ? 'but your personal supply is empty - every one of your workers is already on the board.'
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
    logEvent('ui', `Recruit refused on ${islandId} (source: ${recruitMode.source})`, {
      islandId,
      source: recruitMode.source,
      legalIslands: recruitMode.legalIslands,
    });
    if (recruitMode.source === 'bridge') {
      alert(`This worker came from a water reward on the bridge you just built, so it must go `
        + `on ${recruitMode.bridgeIslands.join(' or ')} - the two islands that bridge connects.`);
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
    alert(`${islandId} is full - ${cap} workers is its cap, counting every player's workers.`);
    return;
  }

  island.workers[player.id] = (island.workers[player.id] || 0) + 1;
  player.workersInPersonalSupply -= 1;
  recruitMode.placed += 1;

  // R7 — where a recruited worker may go depends on how it was earned, so the
  // source is logged next to the island it landed on.
  logAction('recruit', {
    islandId,
    source: recruitMode.source,
    placed: recruitMode.placed,
    of: recruitMode.count,
  }, player);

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
        note: recruitMode.note,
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
  const bonusPrefix = move3Mode.bonusFlag ? `${describeEntitlement(move3Mode.bonusFlag)} - ` : '';
  let message;
  if (move3Mode.sourceIslandId) {
    message = `Move ${used + 1} of ${MOVE3_MAX} - moving from ${move3Mode.sourceIslandId}. `
      + 'Free anywhere in your own bridge network, 1 coin for one hop across a rival bridge. '
      + `Click ${move3Mode.sourceIslandId} again to pick a different worker.`;
  } else if (used >= MOVE3_MAX) {
    message = `Move ${MOVE3_MAX} of ${MOVE3_MAX} - all moves used.`;
  } else {
    message = `Move ${used + 1} of ${MOVE3_MAX} - click an island where you have a worker.`;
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
    logEvent('ui', `Move 3 refused: ${move3Mode.sourceIslandId} → ${islandId}`, {
      from: move3Mode.sourceIslandId,
      to: islandId,
      blocked: blocked || null,
      reachable: Object.keys(move3Mode.destinations),
    });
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
        + 'out the other side costs a separate movement for each leg - queue them one at a time.');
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
    logEvent('error', `move3 refused: ${e.message}`, {
      path: destination.path,
      cost: destination.cost,
    });
    console.error('[applyMove3Movement] move3 failed:', e.message);
    discardUndoSnapshot();
    isProcessing = false;
    alert(e.message);
    refreshMove3Mode();
    return;
  }
  isProcessing = false;

  // One movement per engine call (R3), so one log line per movement — which is
  // what makes a three-leg journey readable after the fact.
  logAction('move3', {
    movements: [{ path: destination.path.slice() }],
    cost: destination.cost || 0,
    tollTo: destination.tollOwner || null,
    movementNumber: move3Mode.used + 1,
  });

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

  // Kept for the error log below: both are cleared on the way out, including in
  // the catch, so by the time anything goes wrong they no longer say what was
  // being attempted.
  const attemptedMode = currentActionMode;
  const attemptedModeData = { ...actionModeData };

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

      // R7/R8/R12 — a medium island's pagoda tile can award "recruit 2 workers".
      // The engine seats as many as the island has room for and records the rest
      // as pendingStartIslandRecruit; that remainder is placed below, once
      // isProcessing has been cleared. Usually there is nothing to do here.
      recruitAfter = true;
    }

    updateGameDisplay(gameState);
  } catch (e) {
    // The engine refused an action the UI had already offered, which is the
    // single most damning thing a report can contain: the mode and its data say
    // exactly what was being attempted when the two disagreed.
    logEvent('error', `Action failed in ${attemptedMode} mode: ${e.message}`, {
      mode: attemptedMode,
      actionModeData: { ...attemptedModeData },
      stack: e.stack ? String(e.stack) : null,
    });
    console.error('[completeActionMode] Caught error:', e.message, e.stack);
    alert(e.message);
    discardUndoSnapshot();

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

  if (recruitAfter) {
    // R12 — the only recruit prompt a player does not expect. They built a floor
    // on an island whose reward is workers, watched some (or none) of them land
    // there, and are now being asked about the rest. Say why before they click.
    // Phrased to be exact whether ONE worker or BOTH overflowed: the engine fills
    // the island up to the cap, so any overflow at all means it is now full.
    const startNote = attemptedMode === 'pagoda' && attemptedModeData.selectedIslandId
      ? `${getIslandName(attemptedModeData.selectedIslandId)} is now at its worker cap, so `
        + 'these reward workers go on a start island instead.'
      : null;
    applyPendingRecruits(undefined, { startNote });
  }
}

function onUndo() {
  if (undoStack.length === 0) {
    logEvent('ui', 'Undo pressed with an empty undo stack', null);
    return;
  }

  // Logged while the pre-undo state is still live, so the log reads as the
  // sequence the player actually saw: action, then the undo that removed it.
  logAction('undo', { undoStackDepthBefore: undoStack.length });

  gameState = undoStack.pop();
  setUndoAvailable(undoStack.length > 0);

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
    setUndoAvailable(true);
  } catch (e) {
    console.error('Error creating undo snapshot:', e.message);
    throw e;
  }
}

/**
 * Drop the snapshot taken for an action that then failed — the engine refused
 * it, so there is nothing to take back and the snapshot would otherwise let the
 * player "undo" a move they never made.
 */
function discardUndoSnapshot() {
  undoStack.pop();
  setUndoAvailable(undoStack.length > 0);
}

/** The commit point: past this, the turn just played can no longer be undone. */
function clearUndoStack() {
  undoStack = [];
  setUndoAvailable(false);
}

function showEndScreen() {
  // The last line of the log, and the one that says whether the game reached a
  // legitimate end (§8) or simply stopped.
  logAction('gameOver', {
    reason: gameState ? (gameState.gameOverReason ?? null) : null,
    turnCount: gameState ? gameState.turnCount : null,
    scores: gameState
      ? gameState.players.map(p => ({ id: p.id, name: p.name, score: p.score }))
      : null,
  });

  if (gameState) trackGameEnd(gameState, getWinners(gameState));

  const app = document.getElementById('app');
  renderEndScreen(app, gameState, onGameRestart);
}

function onGameRestart() {
  // Clear state and show setup screen
  gameState = null;
  clearUndoStack();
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

/**
 * Say why a worker cannot cross the bridge just built, and record it.
 *
 * The arrow is disabled once the far island is full, so this normally only
 * fires for a click that beat the re-render. It still says it out loud rather
 * than dying quietly: "the button did nothing" is the hardest kind of refusal
 * to report, and the log line is what a bug report needs (Move 3 explains its
 * own refusals the same way).
 */
function reportBridgeMovementFull(islandId, pendingArrivals) {
  const cap = getIslandWorkerCap(gameState, islandId);
  const here = countAllWorkersOnIsland(gameState.islands[islandId]) + pendingArrivals;

  logEvent('ui', `Bridge movement refused: ${islandId} is full`, {
    islandId,
    cap,
    projectedWorkers: here,
    pendingArrivals,
  });

  alert(`${getIslandName(islandId)} is full - ${cap} worker spaces, counting every player's workers.`);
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
 * Hook for the recruit flows (medium-island pagoda reward,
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
