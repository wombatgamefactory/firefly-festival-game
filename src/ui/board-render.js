/**
 * Board rendering and UI display
 * Handles SVG board visualization, player panels, goal cards
 */

import { getIsland, getWaterBonus, getIslandName } from '../engine/boards.js';
import { getWaterRewardTile, getTileSizeForBoard } from '../engine/water-bonuses.js';
import { describeProgress } from '../engine/goal-conditions.js';
import {
  PROSPERITY,
  MAIN_ACTIONS,
  LUCKY_FISH_COSTS,
  ISLAND_SIZES,
  MAX_BRIDGES_PER_CONNECTION,
  RULEBOOK_URL,
  SORIN_BY_PLAYER_COUNT,
  FESTIVAL,
  festivalSorinBonus,
} from '../engine/rules.js';
import { prosperityPayout, getFinalRankings, getWinners, isRaceMode } from '../engine/game.js';
import {
  renderRaceGoalsSection,
  renderRaceGoalPanel,
  attachRaceGoalHandlers,
  getRaceGoalButtonReason,
  setRaceArtLoadedHandler,
} from './race-goals-render.js';
import {
  getMove3BlockReason,
  getIslandWorkerCap,
  countAllWorkersOnIsland,
} from '../engine/movement.js';

/** Islands occupy 3×3 grid cells, anchored at their (x, y). */
const ISLAND_GRID_SIZE = 3;

export function renderGameScreen(container, gameState, onPlayerAction, onUndo) {
  const html = `
    <div class="ff-game">
      <!-- Left column: player details -->
      <div class="ff-column ff-column--players ff-left-panel" id="leftPanel"></div>

      <!-- Action column: the one place the player acts from -->
      <div class="ff-column ff-column--actions ff-action-column">
        <h3 class="ff-column-title">Choose an action</h3>

        <div class="ff-turn-banner" id="turnInfo"></div>

        <!-- What the game is waiting for, and the controls for it. Both sit
             ABOVE the action list: a prompt buried under eight buttons and a
             Lucky Fish table reads as leftover UI, and the player is left
             wondering why the board is still lit. -->
        <div id="actionModeInfo" class="ff-action-mode-info" style="display: none;"></div>

        <!-- Controls for multi-step action modes (Move 3, Recruit) -->
        <div id="actionPanel"></div>

        <!-- Action Menu -->
        <div class="ff-action-menu" id="actionMenu"></div>

        <!-- Undo / End Turn, pinned to the foot of the column -->
        <div class="ff-turn-controls" id="turnControls"></div>
      </div>

      <!-- Centre: the map, running the full height of the page -->
      <div class="ff-board-area">
        <div class="ff-board-svg" id="boardSvg"></div>
      </div>

      <!-- Right column: goals & game state -->
      <div class="ff-column ff-column--goals ff-right-panel" id="rightPanel"></div>
    </div>

    <!-- Festival scoring breakdown, shown over everything once a festival lands -->
    <div id="festivalModal" class="ff-festival-modal" style="display: none;"></div>

    <button id="undoBtn" style="display: none;" onclick=""></button>
  `;

  container.innerHTML = html;

  const undoBtn = container.querySelector('#undoBtn');
  undoBtn.onclick = onUndo;

  // Store onPlayerAction callback for later use
  container._onPlayerAction = onPlayerAction;

  // Render initial display
  updateGameDisplay(gameState, container);
}

export function updateGameDisplay(gameState, container = null) {
  if (!container) {
    container = document.getElementById('app');
  }

  // Race-card artwork is probed once per page load; if it turns up after the
  // first draw, redraw so the real card replaces the fallback.
  lastDisplay = { gameState, container };

  // Update turn info
  const turnInfo = container.querySelector('#turnInfo');
  if (turnInfo) {
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    turnInfo.className = `ff-turn-banner ${currentPlayer.isHuman ? 'ff-turn-banner--you' : 'ff-turn-banner--ai'}`;
    turnInfo.innerHTML = `
      <span class="ff-turn-banner-dot" style="background: var(--player-${currentPlayer.color});"></span>
      <span class="ff-turn-banner-name">${currentPlayer.name}</span>
      <span class="ff-turn-banner-who">${currentPlayer.isHuman ? 'your turn' : 'AI turn'}</span>
    `;
  }

  // Render action menu
  const actionMenuEl = container.querySelector('#actionMenu');
  if (actionMenuEl) {
    renderActionMenu(gameState, actionMenuEl, container._onPlayerAction);
  }

  // Undo / End Turn live at the foot of the action column
  const turnControlsEl = container.querySelector('#turnControls');
  if (turnControlsEl) {
    renderTurnControls(gameState, turnControlsEl, container._onPlayerAction);
  }

  // Render the controls for whichever multi-step action mode is active
  const actionPanelEl = container.querySelector('#actionPanel');
  if (actionPanelEl) {
    renderActionPanel(gameState, actionPanelEl, container._onPlayerAction);
  }

  // Render board
  const boardSvg = container.querySelector('#boardSvg');
  boardSvg._onPlayerAction = container._onPlayerAction;
  renderBoardSimple(gameState, boardSvg);

  // Render player panels
  renderLeftPanel(gameState, container.querySelector('#leftPanel'));
  renderRightPanel(gameState, container.querySelector('#rightPanel'), container._onPlayerAction);
}

// Whether the Undo button has anything left to undo. The undo stack lives in
// main.js and is emptied at the end of every turn (End Turn is the commit
// point), so this is false at the start of a turn and the button says so
// rather than silently doing nothing.
let undoAvailable = false;

export function setUndoAvailable(available) {
  undoAvailable = !!available;
}

let lastDisplay = null;
setRaceArtLoadedHandler(() => {
  if (lastDisplay && lastDisplay.gameState && !lastDisplay.gameState.gameOver) {
    updateGameDisplay(lastDisplay.gameState, lastDisplay.container);
  }
});

export function getActionModeInfo() {
  const modeInfo = document.getElementById('actionModeInfo');
  return modeInfo ? modeInfo.dataset.actionMode : null;
}

/**
 * Modes the banner carries its own Cancel for: they are the ones with a partial
 * selection and no controls of their own.
 *
 * Everything else already has an exit — Move 3 and Recruit have panel buttons,
 * the four side-action panels have a Cancel of their own, and `bridgeMovement`
 * comes AFTER the bridge is built, so leaving it is Undo's job, not Cancel's.
 */
const CANCELLABLE_ACTION_MODES = new Set(['bridge', 'pagoda', 'festival']);

export function setActionModeInfo(actionMode, message) {
  const modeInfo = document.getElementById('actionModeInfo');
  if (!modeInfo) return;

  if (!actionMode) {
    modeInfo.dataset.actionMode = '';
    modeInfo.textContent = '';
    modeInfo.style.display = 'none';
    return;
  }

  modeInfo.dataset.actionMode = actionMode;
  modeInfo.style.display = 'block';
  modeInfo.replaceChildren();

  // The prompt goes in its own span so the Cancel button's label is not part of
  // the banner text a bug report reads back.
  const text = document.createElement('span');
  text.className = 'ff-action-mode-text';
  text.textContent = message || `Select target for ${actionMode}...`;
  modeInfo.appendChild(text);

  if (!CANCELLABLE_ACTION_MODES.has(actionMode)) return;

  // A half-made action used to be a trap: every click on another action button
  // was swallowed by the open mode, so a player who picked a target they could
  // not pay for had no way back to the action list. Undo only helps once an
  // action has LANDED — this is the way out before that.
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ff-action-mode-cancel';
  cancel.textContent = 'Cancel';
  cancel.title = 'Cancel this action and choose another';
  cancel.addEventListener('click', () => {
    const app = document.getElementById('app');
    if (app && app._onPlayerAction) app._onPlayerAction({ type: 'cancelMode' });
  });
  modeInfo.appendChild(cancel);
}

/**
 * Which pending entitlement (if any) lets the player take `actionType` as an
 * EXTRA main action, i.e. one that neither requires nor consumes the turn's
 * single main action.
 *
 * This is the one and only hole in the "main action already taken" rule, and it
 * is driven entirely by a flag the ENGINE set — see the pending-action comment
 * block at the top of game.js. A player cannot open the hole themselves: the
 * flag only exists because they paid for a Lucky Fish. main.js consumes it the
 * moment the extra action lands, and endTurn() clears it if unused, so the
 * exception can never be spent twice or leak into another turn.
 *
 * R4: public goal reward tiles are not a rule, so `pendingFreePagoda` and
 * `pendingMove3` no longer exist. Lucky Fish is now the ONLY entitlement, and
 * since B8 it may buy any of the four main actions including Move 3.
 *
 * Returns the flag NAME (so the caller can clear the right one) or null.
 */
export function pendingEntitlementFor(turnState, actionType) {
  const ts = turnState || {};
  if (ts.pendingLuckyFishAction && ts.pendingLuckyFishAction === actionType) {
    return 'pendingLuckyFishAction';
  }
  return null;
}

/** Human-readable banner prefix for an entitlement. */
export function describeEntitlement(flag) {
  switch (flag) {
    case 'pendingLuckyFishAction': return 'LUCKY FISH EXTRA ACTION';
    default:                       return null;
  }
}

/**
 * The next Lucky Fish this PLAYER would place (R1). The track is per-player:
 * their 1st fish costs 3, their 2nd 5, their 3rd 7, indexed by their own
 * `player.fishPlaced`. Returns null once all 3 of their fish are in the Palace.
 * Fish come back (and `fishPlaced` resets to 0) when a festival is held on an
 * island where they have a worker.
 */
export function nextLuckyFishForPlayer(player) {
  const placed = player.fishPlaced || 0;
  if (placed >= LUCKY_FISH_COSTS.length) return null;
  return { index: placed, cost: LUCKY_FISH_COSTS[placed] };
}

/**
 * How many fish this player OWNS. A festival refills them to this, not to a
 * printed 3. `?? ` rather than `||` so a genuine 0 survives.
 *
 * BAL-17 deleted the fish sacrifice, so nothing lowers this any more and it is
 * always 3 — the field is still read rather than assumed, because private goals
 * #26 and #28 are worded against a player's own supply.
 */
export function fishOwnedByPlayer(player) {
  return player.fishMax ?? LUCKY_FISH_COSTS.length;
}


/**
 * B2 (§5.4 req. 2): bridge PIECES touching this island, counting every owner.
 *
 * Dean, 26 July 2026: unique bridges, and bridge length is not relevant. A
 * 4-segment bridge counts once; a second or third bridge stacked on the same
 * pair (B10 allows 3) counts again each time. Mirrors countBridgesOnIsland() in
 * game.js, which is the authority.
 */
export function countBridgesOnIsland(gameState, islandId) {
  let count = 0;
  for (const bridge of gameState.bridges) {
    const conn = gameState.board.connections.find(c => c.id === bridge.connectionId);
    if (!conn) continue;
    if (conn.from === islandId || conn.to === islandId) count++;
  }
  return count;
}

/**
 * Why `playerId` may NOT add a pagoda floor to `islandId`, as a sentence the
 * player can act on — or null if the build is legal.
 *
 * Mirrors buildPagoda()'s validation in rulebook order, so the message names
 * the FIRST thing the player has to fix. This is the explanation layer; the
 * engine still enforces every one of these.
 */
export function getPagodaBlockReason(gameState, islandId, playerId) {
  const island = gameState.islands[islandId];
  if (!island) return `${islandId} is not an island on this board.`;

  // B4 (§5.2) — never on a start island
  if (island.isStarter) {
    return `${islandId} is a start island - pagodas can never be built there.`;
  }

  // Q12, 25 July 2026 — a festival seals the island against further floors
  if (island.pagoda && island.pagoda.sorinCapped) {
    return `${islandId} has already hosted a festival - its pagoda is sealed with a Sōrin, `
      + 'so no more floors can be added.';
  }

  // §5.2 — max height 5
  const height = island.pagoda ? island.pagoda.floors.length : 0;
  if (height >= 5) {
    return `The pagoda on ${islandId} is already at its maximum height of 5 floors.`;
  }

  // §5.2 — you must be standing there
  if ((island.workers[playerId] || 0) === 0) {
    return `You have no worker on ${islandId} - a pagoda may only be built where you stand.`;
  }

  const player = gameState.players[playerId];
  if (player && player.pagodaFloorsRemaining <= 0) {
    return 'You have no pagoda floors left in your supply.';
  }

  return null;
}

/**
 * Why `playerId` may NOT hold a festival on `islandId`, as a sentence the
 * player can act on — or null if every requirement in §5.4 is met.
 *
 * B1/B2: the two requirements the engine used to skip entirely. The strings
 * deliberately name the real blocker and the real numbers ("pagoda is 2 floors,
 * this Medium island needs 3") rather than surfacing a raw engine throw.
 * Requirements are checked in rulebook order so the message names the FIRST
 * thing the player has to fix.
 */
export function getFestivalBlockReason(gameState, islandId, playerId) {
  const island = gameState.islands[islandId];
  const name = getIslandName(islandId);
  if (!island) return `${name} is not an island on this board.`;

  if (island.isStarter) {
    return `${name} is a start island - it has no pagoda spot, so it can never host a festival.`;
  }
  if (island.pagoda && island.pagoda.sorinCapped) {
    return `${name} has already hosted a festival - its pagoda is sealed with a Sōrin.`;
  }

  const size = island.tile ? island.tile.size : null;
  const sizeLabel = size ? size.charAt(0).toUpperCase() + size.slice(1) : 'This';
  const height = island.pagoda ? island.pagoda.floors.length : 0;

  // Req. 1 — minimum pagoda height, printed on the tile (R9)
  const minHeight = size && ISLAND_SIZES[size] ? ISLAND_SIZES[size].minFestivalHeight : 1;
  if (height < minHeight) {
    return `The pagoda on ${name} is ${height} floor${height === 1 ? '' : 's'}, `
      + `and this ${sizeLabel} island needs ${minHeight}.`;
  }

  // Req. 2 — BRIDGES touching the island must be >= the pagoda's height. Every
  // bridge counts once whatever its length, and a second bridge on a pair this
  // island already reaches counts as another one.
  const bridgeCount = countBridgesOnIsland(gameState, islandId);
  if (bridgeCount < height) {
    return `The pagoda on ${name} is ${height} floor${height === 1 ? '' : 's'} but only `
      + `${bridgeCount} bridge${bridgeCount === 1 ? '' : 's'} touch${bridgeCount === 1 ? 'es' : ''} it `
      + `- you need at least ${height}.`;
  }

  // Req. 3 — one of your own workers must be standing there. This is the LAST
  // requirement: BAL-18 removed the fourth (lead the island on pieces, ties
  // allowed), so being outnumbered here blocks nothing.
  if ((island.workers[playerId] || 0) === 0) {
    return `You have no worker on ${name}, and the caller must be present.`;
  }

  return null;
}

/**
 * Every player who could call a festival on this island RIGHT NOW — all three
 * §5.4 requirements met — as player objects. Empty when the island cannot host
 * one at all (start island, already festivalled, pagoda too short, too few
 * bridges) or when nobody has a worker standing there.
 *
 * Deliberately says nothing about whose turn it is or whether their main action
 * is spent: this is a fact about the island. The board's festival-ready glow and
 * the island hover report are both driven from here, so a lit island and its
 * tooltip can never disagree about who may call.
 */
export function getFestivalCallers(gameState, islandId) {
  if (!gameState.islands[islandId]) return [];
  return gameState.players.filter(
    player => getFestivalBlockReason(gameState, islandId, player.id) === null
  );
}

/** "Alice", "Alice or Bob", "Alice, Bob or Carol". */
function joinNames(names) {
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

/**
 * The state of the festival on one island, as a few lines for a hover.
 *
 * Deliberately NOT written from one player's point of view — the question the
 * map has to answer is "what is happening on this island", so it names whoever
 * may call the festival rather than only telling the player on turn about
 * themselves. Turn state is left out for the same reason: an island is ready or
 * it is not, regardless of whose turn it is or whether their action is spent.
 *
 * The §5.4 requirements split cleanly in two, and the report follows the split:
 * height and bridges are facts about the ISLAND (so a failure there is one
 * sentence for everybody), while worker-present is a fact about a PLAYER (so it
 * is answered by naming the players who pass it — since BAL-18 that is simply
 * everyone standing there).
 */
export function getFestivalReport(gameState, islandId) {
  const island = gameState.islands[islandId];
  if (!island) return '';

  const name = getIslandName(islandId);

  if (island.isStarter) {
    return `${name} - start island\n`
      + 'Start islands have no pagoda spot, so a festival can never be held here.';
  }

  const size = island.tile ? island.tile.size : null;
  const spec = size ? ISLAND_SIZES[size] : null;
  const sizeLabel = size ? size.charAt(0).toUpperCase() + size.slice(1) : 'Island';
  const header = `${name} - ${sizeLabel} island`;

  // Q12, 25 July 2026 — one festival per island, and the Sōrin is the record of it
  if (island.pagoda && island.pagoda.sorinCapped) {
    return `${header}\nFestival complete.\n`
      + 'Its pagoda is sealed with a Sōrin - no further festivals, and no further floors.';
  }

  const height = island.pagoda ? island.pagoda.floors.length : 0;
  const minHeight = spec ? spec.minFestivalHeight : 1;
  const bridges = countBridgesOnIsland(gameState, islandId);

  // The two numbers every requirement below is argued from, said once. Bridges
  // are measured against the pagoda's CURRENT height, not the tile minimum —
  // building higher raises the bar, which is the part players misread. With no
  // pagoda at all that bar is zero, so the clause is dropped rather than
  // printing a meaningless "needs 0".
  const facts = `Pagoda ${height} floor${height === 1 ? '' : 's'}, needs ${minHeight} · `
    + `${bridges} bridge${bridges === 1 ? '' : 's'} touching`
    + (height > 0 ? `, needs ${height}` : '');

  if (height < minHeight) {
    const short = minHeight - height;
    return `${header}\n${facts}\n`
      + `No festival yet - the pagoda needs ${short} more floor${short === 1 ? '' : 's'}.`;
  }

  if (bridges < height) {
    const short = height - bridges;
    return `${header}\n${facts}\n`
      + `No festival yet - not enough bridges: a ${height}-floor pagoda needs ${height} bridges `
      + `touching the island, and ${short} ${short === 1 ? 'is' : 'are'} missing. `
      + 'Length does not matter, and a second bridge alongside an existing one counts.';
  }

  // The island is ready. Since BAL-18 that means everybody standing on it may
  // call the festival — being outnumbered is no longer a bar.
  const eligible = getFestivalCallers(gameState, islandId).map(player => player.name);

  if (eligible.length > 0) {
    return `${header}\n${facts}\n`
      + `Festival ready - ${joinNames(eligible)} may call a festival here.`;
  }

  // Ready on paper, but there is nobody here to call it.
  return `${header}\n${facts}\n`
    + 'No festival yet - nobody has a worker here, and the caller must be present.';
}

/**
 * Why no island can host a festival for this player right now, or null if at
 * least one can. This is the per-island half of the festival check only — it
 * deliberately knows nothing about whether the turn's main action is spent, so
 * the Lucky Fish panel (which buys an EXTRA main action) can reuse it.
 *
 * B1/B2 — the requirements are per-island, so a festival is only dead when NO
 * island qualifies. When exactly one island is close, name its blocker;
 * otherwise summarise and let the island click give the detail.
 */
export function getFestivalIslandReason(gameState, playerId) {
  const candidates = gameState.board.islands
    .map(def => def.id)
    .filter(id => !gameState.islands[id].isStarter
      && !(gameState.islands[id].pagoda && gameState.islands[id].pagoda.sorinCapped));
  const reasons = candidates
    .map(id => getFestivalBlockReason(gameState, id, playerId))
    .filter(reason => reason !== null);

  if (reasons.length < candidates.length) return null;

  return candidates.length === 0
    ? 'No island can host a festival - every pagoda is sealed'
    : (reasons.length === 1 ? reasons[0] : 'No island meets all three festival requirements yet');
}

/**
 * Work out why (if at all) an action is unavailable to the current player.
 * Turn-phase enforcement plus cheap resource checks only — per-action
 * preconditions (is there a legal festival island, etc.) come in a later phase.
 * Returns a reason string when unavailable, or null when the action is allowed.
 */
export function getActionUnavailableReason(gameState, actionId) {
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  const turnState = gameState.turnState || {};
  const mainActionDone = !!turnState.mainActionDone;
  const sideActionDone = !!turnState.sideActionDone;

  // Read from the engine's own list so a new main action can never be added to
  // rules.js and left ungated here — which is exactly how Prosperity (BAL-19)
  // shipped with a button that stayed live after the main action was spent.
  const MAIN_ACTION_IDS = Object.values(MAIN_ACTIONS);
  // The side-action ids are the UI's own (the engine has one 'goal' action where
  // the menu has two buttons), so this list stays local. BAL-29 added
  // 'prosperity' — it spends the same one side action as the rest.
  const SIDE_ACTIONS = ['privateGoal', 'publicGoal', 'fish', 'prosperity'];

  if (!currentPlayer.isHuman) {
    return `Waiting for ${currentPlayer.name} (AI) to finish their turn`;
  }

  // An extra main action granted by a Lucky Fish is allowed even once the
  // turn's own main action has been spent.
  //
  // BAL-29 removed the Prosperity special case that used to sit here. Prosperity
  // is no longer a main action at all — it is a SIDE action, listed in
  // SIDE_ACTIONS just below, so the side-action gate handles it and the
  // main-action gate cannot reach it. A fish buys a Bridge, Pagoda, Festival or
  // Move 3 (§7.4) and Prosperity is simply not on that menu any more.
  const entitlement = pendingEntitlementFor(turnState, actionId);

  if (MAIN_ACTION_IDS.includes(actionId) && mainActionDone && !entitlement) {
    return 'Main action already taken this turn';
  }

  if (SIDE_ACTIONS.includes(actionId) && sideActionDone) {
    return 'Side action already taken this turn';
  }

  switch (actionId) {
    // BAL-29: a bonus action, gated on fish in hand and nothing else. It stays
    // live after both slots are spent — that is the rule, not a bug, and it is
    // the mirror image of the BAL-19 defect this function was written for
    // (a Prosperity button that stayed lit when it should have died).
    // BAL-29. The side-action gate above has already refused this if the slot is
    // spent, so all that is left is the fish.
    case 'prosperity': {
      if ((currentPlayer.fish || 0) < PROSPERITY.fishCost) {
        return PROSPERITY.fishCost === 1
          ? 'No Lucky Fish in hand (Prosperity costs a fish)'
          : `Prosperity costs ${PROSPERITY.fishCost} Lucky Fish`;
      }
      return null;
    }
    case 'bridge': {
      if (!(currentPlayer.bridgeTokensRemaining > 0)) {
        return 'No bridge tokens remaining';
      }
      // Like the pagoda and the festival, a bridge is a per-route action, so
      // the button is only alive while SOME route is legal and affordable.
      // Without this the button stayed lit on 0 coins: the player entered
      // bridge mode, picked an island, and was told at the last click that they
      // could not pay — having already been shown a board full of markers.
      const reason = getBridgeBlockReason(gameState, currentPlayer.id);
      if (reason) return reason;
      break;
    }

    case 'pagoda': {
      if (!(currentPlayer.pagodaFloorsRemaining > 0)) {
        return 'No pagoda floors remaining';
      }
      // Like the festival, a pagoda is a per-island action: the button is only
      // dead when NO island qualifies (§5.2 — your worker must stand there, and
      // it must not be a starter, sealed, or already five floors tall).
      const buildable = gameState.board.islands
        .some(def => getPagodaBlockReason(gameState, def.id, currentPlayer.id) === null);
      if (!buildable) {
        return 'No island where you can build - you need a worker off the start islands';
      }
      break;
    }

    case 'move3': {
      // A Move 3 with nowhere to go still costs the turn's main action, so the
      // button is dead until one worker can actually cross something — which on
      // turn one, with no bridges built anywhere, is never.
      const reason = getMove3BlockReason(gameState, currentPlayer.id);
      if (reason) return reason;
      break;
    }

    case 'festival': {
      const reason = getFestivalIslandReason(gameState, currentPlayer.id);
      if (reason) return reason;
      break;
    }

    case 'privateGoal': {
      const hand = currentPlayer.privateGoals || [];
      if (hand.length === 0) {
        return 'No private goal cards in hand';
      }
      // Holding a card is not the same as being able to score it. The button is
      // dead until at least one card in hand actually passes its condition —
      // the same test the claim buttons in the panel use.
      if (!hand.some(goal => isGoalMet(gameState, currentPlayer.id, goal.condition))) {
        return hand.length === 1
          ? 'Your private goal is not met yet'
          : `None of your ${hand.length} private goals are met yet`;
      }
      break;
    }

    case 'publicGoal':
      // Race mode has no stacks (publicGoalStacks is [], and [].every() is true).
      if (isRaceMode(gameState)) return getRaceGoalButtonReason(gameState, currentPlayer);
      if (gameState.publicGoalStacks.every(stack => stack.cards.length === 0)) {
        return 'Every public goal card has been claimed';
      }
      // Only the revealed top card of each stack is claimable (§7.1), so the
      // button is dead unless one of those four is met.
      if (!gameState.publicGoalStacks.some(
        stack => summarisePublicStack(gameState, stack, currentPlayer.id).met
      )) {
        return 'No public goal is met yet - see the Goal Zone for how close you are';
      }
      break;

    // The Lucky Fish does ONE thing — spend a fish for an extra main action.
    // Reporting the spend's price as the blocker here never strands a destitute
    // player, because BAL-19's Prosperity sits in the main-action group above and
    // is never unavailable.
    case 'fish': {
      if (!(currentPlayer.fish > 0)) {
        return 'No lucky fish tokens in your supply';
      }

      // R1 — your own 3/4/5 track, priced from YOUR fishPlaced count.
      const next = nextLuckyFishForPlayer(currentPlayer);
      if (!next) {
        return 'All of your fish are already in the Palace';
      }
      if (currentPlayer.coins < next.cost) {
        return `Your next fish costs ${next.cost} coins (you have ${currentPlayer.coins})`;
      }
      break;
    }

    default:
      break;
  }

  return null;
}

function renderActionMenu(gameState, container, onPlayerAction) {
  // Grouped so the column reads top-to-bottom as the turn actually plays out:
  // one main action, then one side action, then End Turn.
  const groups = [
    {
      key: 'main',
      title: 'Main action',
      note: 'one per turn',
      doneFlag: 'mainActionDone',
      // One line of "what this actually does", straight from the rules (§5),
      // so a new player never has to guess what a button will cost them.
      actions: [
        { id: 'bridge', label: 'Bridge', image: 'images/action_bridge.png',
          desc: 'Straight line between two islands · 1 coin per space · then move workers across' },
        { id: 'pagoda', label: 'Pagoda', image: 'images/action_build_pagoda.png',
          desc: 'Free floor where you have a worker · max height 5 · take the island reward' },
        { id: 'move3', label: 'Move 3', image: 'images/action_move_3.png',
          desc: '3 movements · a chain of your own bridges is 1 move · 1 coin per rival bridge' },
        { id: 'festival', label: 'Festival', image: 'images/action_festival.png',
          desc: 'Score the island · needs the pagoda height, bridges and a worker of yours' },
      ],
    },
    {
      key: 'side',
      title: 'Side action',
      note: 'one per turn',
      doneFlag: 'sideActionDone',
      actions: [
        { id: 'privateGoal', label: 'Private Goal', image: 'images/action_complete_goal_private.png',
          desc: 'Reveal one you have met for its VP · 1 goal a turn' },
        isRaceMode(gameState)
          ? { id: 'publicGoal', label: 'Public Goal', image: 'images/action_complete_goal_public.png',
              desc: 'Claim a public goal you have met · first scores most · costs one worker · 1 goal a turn' }
          : { id: 'publicGoal', label: 'Public Goal', image: 'images/action_complete_goal_public.png',
              desc: 'Claim the top card of a stack you have met · reveals a harder one · 1 goal a turn' },
        // BAL-29: the two fish buttons are deliberately adjacent and worded as a
        // pair, because they are one decision — which of the two areas this fish
        // goes to. The Palace charges and buys an action; Prosperity pays.
        { id: 'fish', label: 'Lucky Fish', image: 'images/action_lucky_fish.png',
          desc: `To the Palace · pay ${LUCKY_FISH_COSTS.join(' / ')} coins · take an extra main action` },
        { id: 'prosperity', label: 'Prosperity', image: 'images/action_prosperity.png',
          desc: 'To the Prosperity area · pay nothing · take '
            + `${prosperityPayout(gameState, gameState.currentPlayerIndex)} coins · `
            + 'fish return at a festival' },
      ],
    },
  ];

  const activeMode = getActionModeInfo();
  const turnStateNow = gameState.turnState || {};

  let html = '';

  for (const group of groups) {
    const used = !!turnStateNow[group.doneFlag];

    html += `
      <div class="ff-action-group ff-action-group--${group.key}">
        <div class="ff-action-group-head">
          <span class="ff-action-group-title">${group.title}</span>
          <span class="ff-action-group-state ${used ? 'ff-action-group-state--used' : ''}">
            ${used ? 'Used' : group.note}
          </span>
        </div>
        <div class="ff-action-buttons">
    `;

    for (const action of group.actions) {
      const unavailableReason = getActionUnavailableReason(gameState, action.id);
      const isAvailable = !unavailableReason;
      const disabledClass = !isAvailable ? 'disabled' : '';
      // A pending entitlement (Lucky Fish extra action, free pagoda floor, bonus
      // Move 3) is worth shouting about — it is the only way an action can be
      // taken after the main action has gone.
      const entitlement = isAvailable
        ? describeEntitlement(pendingEntitlementFor(gameState.turnState, action.id))
        : null;
      const title = isAvailable
        ? (entitlement ? `${action.label} - ${entitlement} available (free)` : action.label)
        : `${action.label} - ${unavailableReason}`;
      const isActive = activeMode === action.id;

      html += `
        <button
          class="ff-action-button ${disabledClass} ${entitlement ? 'ff-action-button--bonus' : ''} ${isActive ? 'ff-action-button--active' : ''}"
          data-action="${action.id}"
          title="${title}"
          ${!isAvailable ? 'disabled' : ''}
        >
          <img src="${action.image}" alt="${action.label}" class="ff-action-icon" />
          <span class="ff-action-label">${action.label}</span>
          ${action.desc ? `<span class="ff-action-desc">${action.desc}</span>` : ''}
          ${entitlement ? '<span class="ff-action-bonus-flag">FREE</span>' : ''}
        </button>
      `;
    }

    html += '</div>';

    // The Lucky Fish price list belongs with the button that spends it
    if (group.key === 'side') {
      html += renderFishStripHtml(gameState);
    }

    html += '</div>';
  }

  container.innerHTML = html;

  // Attach event listeners to action buttons
  container.querySelectorAll('.ff-action-button:not(:disabled)').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const actionId = e.currentTarget.dataset.action;
      if (onPlayerAction) {
        onPlayerAction(actionId);
      }
    });
  });
}

/**
 * Undo / End Turn. They belong to the turn rather than to the 8 actions, so
 * they sit at the foot of the action column, below whatever panel is open.
 */
function renderTurnControls(gameState, container, onPlayerAction) {
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  const turnState = gameState.turnState || {};
  const endTurnDisabled = !currentPlayer.isHuman;
  // A recruit owed by a water reward is why the board is still lit after the
  // bridge is finished. Saying "safe to end your turn" underneath it is the
  // opposite of the truth, and makes the highlight look like a leftover.
  const owesRecruit = getActionModeInfo() === 'recruit';
  const endTurnHint = endTurnDisabled
    ? `${currentPlayer.name} (AI) is thinking...`
    : (owesRecruit
      ? 'Place your recruited worker on a glowing island first'
      : (turnState.mainActionDone
        ? 'Main action taken - safe to end your turn'
        : 'Main action not yet taken'));
  const endTurnTitle = endTurnDisabled
    ? `Waiting for ${currentPlayer.name} (AI) to finish their turn`
    : 'Finish your turn and pass to the next player';

  // Undo only ever reaches back to the start of the CURRENT turn — End Turn
  // commits. With nothing taken back yet this turn there is nothing to undo.
  const undoDisabled = !currentPlayer.isHuman || !undoAvailable;
  const undoTitle = !currentPlayer.isHuman
    ? 'Undo is only available on your own turn'
    : (undoAvailable
      ? 'Undo the last action (this turn only - End Turn commits)'
      : 'Nothing to undo - Undo only goes back to the start of your turn');

  container.innerHTML = `
    <span class="ff-turn-controls-hint">${endTurnHint}</span>
    <a class="ff-rulebook-link" href="${RULEBOOK_URL}" target="_blank" rel="noopener"
       title="Open the full rulebook (PDF) in a new tab">
      <span aria-hidden="true">📖</span> Rulebook
    </a>
    <div class="ff-turn-controls-buttons">
      <button
        class="ff-undo-button ${undoDisabled ? 'disabled' : ''}"
        onclick="document.getElementById('undoBtn').click()"
        title="${undoTitle}"
        ${undoDisabled ? 'disabled' : ''}
      >
        Undo
      </button>
      <button
        class="ff-end-turn-button ${endTurnDisabled ? 'disabled' : ''}"
        data-action="endTurn"
        title="${endTurnTitle}"
        ${endTurnDisabled ? 'disabled' : ''}
      >
        End Turn
      </button>
    </div>
  `;

  const endTurnBtn = container.querySelector('.ff-end-turn-button:not(:disabled)');
  if (endTurnBtn && onPlayerAction) {
    endTurnBtn.addEventListener('click', () => onPlayerAction('endTurn'));
  }
}

/** Read a JSON blob that main.js parked on the action-mode-info element. */
function readModeData(key) {
  const modeInfo = document.getElementById('actionModeInfo');
  if (!modeInfo) return {};
  try {
    return JSON.parse(modeInfo.dataset[key] || '{}');
  } catch (e) {
    console.warn(`[board-render] could not parse ${key}:`, e.message);
    return {};
  }
}

/** Human-readable toll for a destination: "Free" or "2 coins". */
function describeToll(cost) {
  if (!cost) return 'Free';
  return `${cost} coin${cost === 1 ? '' : 's'}`;
}

/** "S1 → A → B" */
function describePath(path) {
  return path.join(' → ');
}

/**
 * Controls for the multi-step action modes. Sits above the board so it never
 * covers an island the player has to click.
 */
/**
 * Modes whose panel is a decision list rather than a board interaction, so it
 * opens as a centred modal instead of being squeezed into the foot of the
 * action column. Move 3 and Recruit are deliberately NOT here: their panels
 * accompany island clicks, so covering the map would make them unusable.
 *
 * Lucky Fish closes itself the moment a choice is made — picking the extra
 * action switches the mode to bridge/pagoda/festival, which is not a modal
 * mode, so the board is clear for the island click that follows.
 */
const MODAL_PANEL_MODES = ['publicGoal', 'privateGoal', 'fish'];

function renderActionPanel(gameState, container, onPlayerAction) {
  const mode = getActionModeInfo();
  const panels = {
    move3: renderMove3Panel,
    recruit: renderRecruitPanel,
    publicGoal: renderPublicGoalPanel,
    privateGoal: renderPrivateGoalPanel,
    fish: renderFishPanel,
  };

  const render = panels[mode];
  const isModal = MODAL_PANEL_MODES.includes(mode);

  container.classList.toggle('ff-modal-host', isModal);
  // The race-goal modal is taller than the classic list. See the .ff-modal-host--race rule.
  container.classList.toggle('ff-modal-host--race',
    isModal && mode === 'publicGoal' && isRaceMode(gameState));

  if (!render) {
    container.innerHTML = '';
    container.style.display = 'none';
    delete container.dataset.openMode;
    return;
  }

  render(gameState, container, onPlayerAction);

  // An inline panel that opens below the fold is no use: bring it into view
  // once, when its mode opens. Only on the change, so a refresh mid-action
  // never yanks the column out from under the player.
  if (!isModal && container.dataset.openMode !== mode) {
    container.scrollIntoView({ block: 'nearest' });
  }
  container.dataset.openMode = mode;

  if (isModal) {
    // The panel renderers set display:block for the inline case; the modal host
    // needs to be a flex container so its card sits in the middle of the screen.
    container.style.display = 'flex';
    bindModalDismiss(container, onPlayerAction);
  }
}

/**
 * Clicking the dimmed backdrop closes the modal, exactly as the Cancel button
 * does. Bound once per container — the panel's innerHTML is replaced on every
 * refresh, but the host element itself survives.
 */
function bindModalDismiss(container, onPlayerAction) {
  container._onCancel = onPlayerAction;
  if (container._modalDismissBound) return;
  container._modalDismissBound = true;

  container.addEventListener('click', (e) => {
    if (e.target === container && container.classList.contains('ff-modal-host')) {
      if (container._onCancel) container._onCancel({ type: 'cancelMode' });
    }
  });

  // Esc closes it too. One listener for the life of the document; it does
  // nothing unless a modal is actually open.
  if (!document._ffModalEscBound) {
    document._ffModalEscBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const host = document.getElementById('actionPanel');
      if (host && host.classList.contains('ff-modal-host') && host._onCancel) {
        host._onCancel({ type: 'cancelMode' });
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Goal / Lucky Fish shared display helpers
// ---------------------------------------------------------------------------

/** What each goal metric is actually counting, for the progress readout. */
const METRIC_UNITS = {
  longestBridge:     'bridge cells',
  workerIslands:     'islands with workers',
  pagodaIslands:     'islands with a pagoda',
  coins:             'coins',
  bridgesFromIsland: 'bridges from one island',
  pagodaHeight:      'floors high',
};

/* Short units, for the public stack readout only. The card's own sentence sits
   directly above it — "Have Workers on this many islands, or more." — so the
   readout has to name the thing being counted, not restate the condition. The
   long forms above still carry tooltips and the claim panel, where there is no
   sentence to lean on. Short units are what let "1 / 4 islands" hold one line
   in a 280px column where "1 / 4 islands with workers" took two. */
const METRIC_UNITS_SHORT = {
  longestBridge:     'cells',
  workerIslands:     'islands',
  pagodaIslands:     'islands',
  coins:             'coins',
  bridgesFromIsland: 'bridges',
  pagodaHeight:      'floors',
};

/**
 * "3 / 4 islands with workers", or for the `N x2` cards
 * "1 / 2 islands at 3+ (best 4)".
 */
function describeGoalProgress(progress, condition) {
  if (progress.onIslands > 1) {
    return `${progress.islandsMeeting} / ${progress.onIslands} islands at ${progress.required}+ `
      + `(best island: ${progress.current})`;
  }
  const unit = METRIC_UNITS[condition.metric] || '';
  return `${progress.current} / ${progress.required} ${unit}`.trim();
}

/**
 * The same progress, as markup rather than a sentence.
 *
 * The stack used to print the target twice — once as a big standalone number
 * and again inside "5 / 8 coins" — which put four unrelated figures on a card
 * two inches tall and left the player working out which one was the goal.
 * There is one number pair now, and typography does the labelling: the target
 * carries the weight the standalone figure used to, and what you actually hold
 * sits beside it at body size. `5 / **8** coins` says "you have five, you need
 * eight" without a caption.
 */
function goalReadoutHtml(progress, condition) {
  if (progress.onIslands > 1) {
    return `
      <span class="ff-goal-have">${progress.islandsMeeting}</span>
      <span class="ff-goal-slash">/</span>
      <span class="ff-goal-need">${progress.onIslands}</span>
      <span class="ff-goal-unit">islands at ${progress.required}+</span>
      <span class="ff-goal-aside">best ${progress.current}</span>
    `;
  }
  const unit = METRIC_UNITS_SHORT[condition.metric] || '';
  return `
    <span class="ff-goal-have">${progress.current}</span>
    <span class="ff-goal-slash">/</span>
    <span class="ff-goal-need">${progress.required}</span>
    <span class="ff-goal-unit">${unit}</span>
  `;
}

/** 0-100, for the progress bar fill. */
function progressPercent(progress) {
  if (progress.onIslands > 1) {
    if (!progress.onIslands) return 0;
    return Math.min(100, Math.round((progress.islandsMeeting / progress.onIslands) * 100));
  }
  if (!progress.required) return 0;
  return Math.min(100, Math.round((progress.current / progress.required) * 100));
}

/**
 * Everything the UI needs to know about a public goal stack for the player
 * currently on turn: the top card, whether its condition is met, and by how far.
 */
/**
 * Is this goal's condition satisfied for `playerId` right now?
 *
 * Fails OPEN: a condition the engine cannot evaluate counts as claimable, so a
 * malformed card can only ever cost the player a wasted click on a panel that
 * says NOT YET — never a goal they were entitled to claim.
 */
function isGoalMet(gameState, playerId, condition) {
  try {
    const progress = describeProgress(gameState, playerId, condition);
    return progress ? progress.met !== false : true;
  } catch (e) {
    console.warn('[board-render] could not evaluate goal condition:', e.message);
    return true;
  }
}

function summarisePublicStack(gameState, stack, playerId) {
  const card = stack.cards[0] || null;
  if (!card) {
    return { card: null, met: false, progress: null, text: 'All cards claimed' };
  }
  const progress = describeProgress(gameState, playerId, card.condition);
  return {
    card,
    met: progress.met,
    progress,
    text: describeGoalProgress(progress, card.condition),
  };
}


// ---------------------------------------------------------------------------
// Side-action panels: Public Goal, Private Goal, Lucky Fish
// ---------------------------------------------------------------------------

function renderPublicGoalPanel(gameState, container, onPlayerAction) {
  const player = gameState.players[gameState.currentPlayerIndex];

  if (isRaceMode(gameState)) {
    // actionModeData rides on the banner element (see storeActionModeData in
    // main.js); raceGoalIndex is set once a card is chosen with an empty supply.
    let picked = null;
    try {
      const data = JSON.parse(document.getElementById('actionModeInfo')?.dataset.actionModeData || '{}');
      if (typeof data.raceGoalIndex === 'number') picked = data.raceGoalIndex;
    } catch (e) {
      picked = null;
    }
    renderRaceGoalPanel(gameState, container, picked);
    attachPanelButtons(container, onPlayerAction);
    attachRaceGoalHandlers(container, onPlayerAction);
    return;
  }

  const rows = gameState.publicGoalStacks.map((stack, index) => {
    const summary = summarisePublicStack(gameState, stack, player.id);

    if (!summary.card) {
      return `
        <li class="ff-claim-row ff-claim-row--spent">
          <span class="ff-claim-name">${stack.name}</span>
          <span class="ff-claim-detail">All 6 cards claimed</span>
        </li>
      `;
    }

    return `
      <li class="ff-claim-row ${summary.met ? 'ff-claim-row--met' : 'ff-claim-row--unmet'}">
        <span class="ff-claim-name">${stack.name} <em>${summary.card.label}</em></span>
        <span class="ff-claim-detail">
          ${summary.card.vp} VP &nbsp;·&nbsp; ${summary.text}
        </span>
        <button
          class="ff-panel-button ${summary.met ? 'ff-panel-button--primary' : ''}"
          data-panel-action="claimPublicGoal"
          data-stack-index="${index}"
          title="${summary.met ? 'Claim this goal' : `Not met yet - ${summary.text}`}"
          ${summary.met ? '' : 'disabled'}
        >${summary.met ? `Claim ${summary.card.vp} VP` : 'Not met'}</button>
      </li>
    `;
  }).join('');

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Complete a Public Goal</span>
        <span class="ff-move-coins">Side action - your main action is untouched</span>
      </div>
      <ul class="ff-claim-list">${rows}</ul>
      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button" data-panel-action="cancelMode">Cancel</button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

/**
 * The Private Goal panel does ONE thing again: CLAIM a goal you have met for its
 * VP (§7.2). That is the side action, one goal a turn, shared with public goals.
 *
 * BAL-19 deleted the Bin button that used to sit beside every card — a private
 * goal is a quest, not currency. The rescue it was doing is Prosperity, in the
 * main-action group.
 */
function renderPrivateGoalPanel(gameState, container, onPlayerAction) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const goals = player.privateGoals || [];
  const sideActionDone = !!(gameState.turnState || {}).sideActionDone;

  const rows = goals.map((goal, index) => {
    // All 50 cards from §11 carry a real, machine-checkable condition, so the
    // met state is genuine — the row used to be hard-coded `--met`, which showed
    // every unmet goal styled as claimable and offered live claim buttons the
    // engine then refused.
    const progress = describeProgress(gameState, player.id, goal.condition);
    const met = progress.met;
    const claimable = met && !sideActionDone;
    const claimWhy = met
      ? (sideActionDone ? ' title="You have already used your side action this turn"' : '')
      : ' title="You do not meet this goal yet"';

    return `
      <li class="ff-claim-row ${met ? 'ff-claim-row--met' : ''}">
        <span class="ff-claim-name">${goal.title} <em>${goal.vp} VP</em></span>
        <span class="ff-claim-text">${goal.text}</span>
        <span class="ff-claim-detail">
          ${describeGoalProgress(progress, goal.condition)}
          <span class="ff-goal-badge ff-goal-badge--${met ? 'met' : 'unmet'}">${met ? 'READY' : 'NOT YET'}</span>
        </span>
        <span class="ff-claim-buttons">
          <button class="ff-panel-button ff-panel-button--primary" ${claimable ? '' : 'disabled'}${claimWhy}
                  data-panel-action="claimPrivateGoal"
                  data-goal-index="${index}">Claim ${goal.vp} VP</button>
        </span>
      </li>
    `;
  }).join('');

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Your Private Goals</span>
        <span class="ff-move-coins">Secret to you · ${player.coins} coins</span>
      </div>
      <div class="ff-action-panel-note">
        <strong>Claim</strong> a goal you have met and score the VP printed on it
        (§7.2). That is your <strong>side action</strong> - one goal per turn,
        public or private.
        ${sideActionDone ? '<em>Your side action is already spent this turn.</em>' : ''}
      </div>
      <ul class="ff-claim-list">${rows || '<li class="ff-move-list-empty">No private goals in hand.</li>'}</ul>
      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button" data-panel-action="cancelMode">Cancel</button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

/**
 * Use a Lucky Fish (§7.4, R1, B8).
 *
 * ONE option again since BAL-17 deleted the sacrifice: place a fish in the Palace
 * and pay your own next price (3 / 4 / 5 — R1, the track is per-player, never a
 * shared strip), then take an extra main action. B8: any of the four, Move 3
 * included.
 */
function renderFishPanel(gameState, container, onPlayerAction) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const next = nextLuckyFishForPlayer(player);
  const owned = fishOwnedByPlayer(player);

  const extraActions = [
    { id: 'bridge',   label: 'Build a Bridge' },
    { id: 'pagoda',   label: 'Build a Pagoda' },
    { id: 'move3',    label: 'Move 3' },
    { id: 'festival', label: 'Hold a Festival' },
  ];

  const affordable = !!next && player.coins >= next.cost && player.fish >= 1;

  const buttons = extraActions.map(extra => {
    let reason = null;
    if (!next) reason = 'All of your fish are already in the Palace';
    else if (player.fish < 1) reason = 'No fish tokens left';
    else if (player.coins < next.cost) reason = `Your next fish costs ${next.cost} coins`;
    else if (extra.id === 'bridge' && player.bridgeTokensRemaining <= 0) reason = 'No bridge tokens remaining';
    else if (extra.id === 'pagoda' && player.pagodaFloorsRemaining <= 0) reason = 'No pagoda floors remaining';
    // Only the PER-ISLAND test here. getActionUnavailableReason() would also
    // report 'Main action already taken this turn', which is exactly the case a
    // Lucky Fish exists to buy out of — that check killed the Festival button
    // on virtually every fish spend.
    else if (extra.id === 'festival') reason = getFestivalIslandReason(gameState, player.id);

    return `
      <button class="ff-panel-button ${reason ? '' : 'ff-panel-button--primary'}"
              data-panel-action="fishChoose"
              data-extra-action="${extra.id}"
              title="${reason || `Pay ${next.cost} coins + 1 fish, then ${extra.label}`}"
              ${reason ? 'disabled' : ''}>${extra.label}</button>
    `;
  }).join('');

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Lucky Fish</span>
        <span class="ff-move-counter">${next
          ? `Your fish ${next.index + 1} of ${owned} · ${next.cost} coins`
          : `All ${owned} fish placed`}</span>
        <span class="ff-move-coins">You have ${player.coins} coins and ${player.fish} fish</span>
      </div>

      ${renderFishTrackHtml(gameState)}

      <div class="ff-action-panel-note">
        <strong>Spend a fish:</strong> place one in the Palace and pay <strong>your own</strong>
        next price (${LUCKY_FISH_COSTS.join(', then ')} coins - every player climbs their own
        ladder), then immediately take an extra <strong>Bridge, Pagoda, Move 3 or
        Festival</strong> action. The extra action does not use up your main action, and your
        fish all come back when a festival is held on an island where you have a worker.
        ${affordable ? '' : '<em>You cannot afford your next fish right now.</em>'}
      </div>

      <div class="ff-action-panel-buttons">
        ${buttons}
      </div>

      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button" data-panel-action="cancelMode">Cancel</button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

/**
 * The Lucky Fish tracks — one row per player (R1).
 *
 * There is no shared 3-slot strip any more. Each player has their own 3/4/5
 * ladder and their own `fishPlaced` position on it, so the panel has to show
 * every player's ladder to be readable: you need to see that a rival's next
 * fish costs 5 while yours still costs 3.
 *
 * A rung beyond a player's own `fishMax` renders as struck through rather than
 * hidden, so the row keeps its width. Nothing lowers `fishMax` since BAL-17
 * deleted the fish sacrifice, so no rung is ever struck through today — the
 * branch is kept because it is what makes the ladder honest if it ever is.
 */
function renderFishTrackHtml(gameState) {
  const currentId = gameState.currentPlayerIndex;

  return gameState.players.map(player => {
    const placed = player.fishPlaced || 0;
    const owned = fishOwnedByPlayer(player);
    const next = nextLuckyFishForPlayer(player);

    const slots = LUCKY_FISH_COSTS.map((cost, index) => {
      const gone = index >= owned;
      const spent = !gone && index < placed;
      const isNext = !gone && next && next.index === index;
      const state = gone ? 'not owned' : (spent ? 'placed' : (isNext ? 'next' : 'free'));
      return `
        <div class="ff-fish-slot ${gone ? 'ff-fish-slot--gone' : (spent ? 'ff-fish-slot--taken' : 'ff-fish-slot--free')} ${isNext ? 'ff-fish-slot--next' : ''}"
             data-slot-index="${index}">
          <div class="ff-fish-slot-cost">${cost}<span>c</span></div>
          <div class="ff-fish-slot-owner" ${spent ? `style="color: var(--player-${player.color});"` : ''}>
            ${state}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="ff-fish-player-track ${player.id === currentId ? 'ff-fish-player-track--active' : ''}">
        <div class="ff-fish-player-name" style="color: var(--player-${player.color});">
          ${player.name}
          <span class="ff-fish-player-state">
            ${placed}/${owned} in Palace · ${player.fish} in supply
          </span>
        </div>
        <div class="ff-fish-track">${slots}</div>
      </div>
    `;
  }).join('');
}

/**
 * The Lucky Fish price list, compact enough to sit under the Lucky Fish button
 * in the action column: one row per player, three pips each (3 / 4 / 5 coins),
 * filled in that player's colour once spent. It is what you weigh when deciding
 * whether to press the button, so it belongs next to the button — not filed
 * among the goals.
 */
function renderFishStripHtml(gameState) {
  const currentId = gameState.currentPlayerIndex;

  const rows = gameState.players.map(player => {
    const placed = player.fishPlaced || 0;
    const owned = fishOwnedByPlayer(player);
    const next = nextLuckyFishForPlayer(player);

    const pips = LUCKY_FISH_COSTS.map((cost, index) => {
      // A rung beyond this player's own `fishMax` is a fish they do not own —
      // struck out rather than dropped, so the row stays the same width. Nothing
      // lowers `fishMax` since BAL-17, so this never fires today.
      const gone = index >= owned;
      const spent = !gone && index < placed;
      const isNext = !gone && next && next.index === index;
      return `
        <span class="ff-fish-pip ${gone ? 'ff-fish-pip--gone' : ''} ${spent ? 'ff-fish-pip--spent' : ''} ${isNext ? 'ff-fish-pip--next' : ''}"
              ${spent ? `style="background: var(--player-${player.color});"` : ''}
              title="${cost} coins${gone ? ' - this player does not own that fish'
                : (spent ? ' - spent' : (isNext ? ' - next for this player' : ''))}">${cost}</span>
      `;
    }).join('');

    return `
      <div class="ff-fish-row ${player.id === currentId ? 'ff-fish-row--active' : ''}">
        <span class="ff-fish-row-name">
          <span class="ff-fish-row-dot" style="background: var(--player-${player.color});"></span>${player.name}
        </span>
        <span class="ff-fish-row-pips">${pips}</span>
        <span class="ff-fish-row-supply" title="Fish tokens left in supply">${player.fish}<img
          class="ff-fish-row-icon" src="images/icons/fish.png" alt=" fish" /></span>
      </div>
    `;
  }).join('');

  return `
    <div class="ff-fish-strip">
      <div class="ff-fish-strip-head">
        <img class="ff-fish-strip-icon" src="images/icons/lucky_fish.png" alt="" />
        <span>Lucky Fish - cost of your next fish</span>
      </div>
      ${rows}
    </div>
  `;
}

function renderMove3Panel(gameState, container, onPlayerAction) {
  const data = readModeData('move3Data');
  const max = data.max || 3;
  const used = data.used || 0;
  const spent = data.spent || 0;
  const player = gameState.players[gameState.currentPlayerIndex];

  // Each movement is applied as it is made, so this is a progress readout, not
  // a queue waiting to be confirmed.
  const pips = Array.from({ length: max }, (_, i) => `
    <span class="ff-move-pip ${i < used ? 'ff-move-pip--used' : ''} ${i === used ? 'ff-move-pip--next' : ''}"></span>
  `).join('');

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Move ${Math.min(used + 1, max)} of ${max}</span>
        <span class="ff-move-pips">${pips}</span>
      </div>

      <div class="ff-action-panel-note">
        Click a worker's island, then where it goes - it moves straight away.
        Free anywhere in your own bridge network; 1 coin for one hop across a rival
        bridge.${spent > 0 ? ` <em>${spent} coin${spent === 1 ? '' : 's'} paid in tolls; ${player.coins} left.</em>` : ''}
      </div>

      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button ff-panel-button--primary" data-panel-action="move3Done">
          ${used > 0 ? 'Done moving' : 'Cancel'}
        </button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

function renderRecruitPanel(gameState, container, onPlayerAction) {
  const data = readModeData('recruitData');
  const count = data.count || 0;
  const placed = data.placed || 0;
  const player = gameState.players[gameState.currentPlayerIndex];
  const shortfall = (data.requested || count) > count;
  const legal = data.legalIslands || [];
  const isBridge = data.source === 'bridge';

  const legalNames = legal.map(getIslandName);
  const where = isBridge
    ? `Water reward - place on either island the new bridge connects: <strong>${legalNames.join(' or ') || '-'}</strong>.`
    : `Place on either <strong>start island</strong> (${legalNames.join(' or ') || 'both are full'}).`;

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Recruit workers</span>
        <span class="ff-move-counter" id="recruitCounter">${placed}/${count} placed</span>
        <span class="ff-move-coins">Personal supply: ${player.workersInPersonalSupply}</span>
      </div>

      <div class="ff-action-panel-note">
        ${data.note ? `${data.note} ` : ''}${where}
        Islands at their worker cap (all players counted) are not offered.
        ${shortfall ? `<em>Your supply only covers ${count} of the ${data.requested} workers.</em>` : ''}
      </div>

      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button" data-panel-action="recruitSkip">Skip remaining</button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

/**
 * Wire every enabled [data-panel-action] button in `container` to onPlayerAction.
 * Optional data-* attributes ride along as action fields, so a panel button can
 * carry which stack / goal / reward / extra action it means without each panel
 * needing its own listener code.
 */
function attachPanelButtons(container, onPlayerAction) {
  if (!onPlayerAction) return;
  container.querySelectorAll('[data-panel-action]:not(:disabled)').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const data = e.currentTarget.dataset;
      const action = { type: data.panelAction };
      if (data.stackIndex !== undefined) action.stackIndex = parseInt(data.stackIndex, 10);
      if (data.goalIndex !== undefined) action.goalIndex = parseInt(data.goalIndex, 10);
      if (data.fromIsland !== undefined) action.fromIslandId = data.fromIsland;
      if (data.reward) action.reward = data.reward;
      if (data.bonus) action.bonus = data.bonus;
      if (data.extraAction) action.extraAction = data.extraAction;
      onPlayerAction(action);
    });
  });
}

function renderBoard(gameState, svgContainer) {
  const board = gameState.board;
  const mapImage = board.name === '12-island' ? 'small_map.png' : 'large_map.png';

  // Maintain square grid cells: aspect ratio = gridWidth:gridHeight
  const aspectRatio = board.gridWidth / board.gridHeight;

  // Create HTML overlay structure with background image
  let html = `
    <div class="ff-board-background" style="
      background-image: url('${mapImage}');
      background-size: cover;
      background-repeat: no-repeat;
      background-position: center;
      background-color: var(--bg-dark);
      aspect-ratio: ${aspectRatio};
      width: 100%;
    ">
      <div class="ff-board-overlay">
  `;

  // Calculate scaling based on square grid cells
  // Each cell width/height percentage is the same to maintain square cells
  const cellSizePct = 100 / board.gridWidth;

  // Draw bridges (behind islands)
  for (const bridge of gameState.bridges) {
    const connectionId = bridge.connectionId;
    const parts = connectionId.split('-');
    const fromIsland = gameState.islands[parts[0]];
    const toIsland = gameState.islands[parts[1]];

    if (!fromIsland || !toIsland) continue;

    const x1Pct = (fromIsland.x + 1.25) * cellSizePct;
    const y1Pct = (fromIsland.y + 1.25) * cellSizePct;
    const x2Pct = (toIsland.x + 1.25) * cellSizePct;
    const y2Pct = (toIsland.y + 1.25) * cellSizePct;

    const player = gameState.players[bridge.ownerId];
    const color = `var(--player-${player.color})`;

    html += `
      <svg class="ff-bridge-line" style="
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
      " viewBox="0 0 100 100" preserveAspectRatio="none">
        <line x1="${x1Pct}" y1="${y1Pct}" x2="${x2Pct}" y2="${y2Pct}"
              stroke="var(--player-${player.color})" stroke-width="0.5" opacity="0.8" />
      </svg>
    `;
  }

  // Draw islands with overlays
  // Islands appear to be 2.5×2.5 grid cells based on visual inspection
  const islandSizeCells = 2.5;

  for (const islandDef of board.islands) {
    const island = gameState.islands[islandDef.id];
    const xPct = island.x * cellSizePct;
    const yPct = island.y * cellSizePct;
    const widthPct = islandSizeCells * cellSizePct;
    const heightPct = islandSizeCells * cellSizePct;

    // Island overlay with click target - use aspect-ratio to keep square
    html += `
      <div class="ff-island-overlay" data-island-id="${island.id}" style="
        position: absolute;
        left: ${xPct}%;
        top: ${yPct}%;
        width: ${widthPct}%;
        aspect-ratio: 1;
        border: 2px solid rgba(255, 255, 255, 0.3);
        border-radius: 4px;
        cursor: pointer;
        background: rgba(0, 0, 0, 0.1);
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        font-size: ${widthPct * 0.4}px;
        font-weight: bold;
        color: var(--cream);
        text-shadow: 1px 1px 2px rgba(0, 0, 0, 0.8);
      ">
        <div>${island.id}</div>
    `;

    if (!island.isStarter && island.tile) {
      html += `<div style="font-size: ${Math.min(widthPct, heightPct) * 0.25}px;">${island.tile.vp} VP</div>`;
    }

    // Worker count badge
    let workerCount = 0;
    for (const playerId in island.workers) {
      workerCount += island.workers[playerId] || 0;
    }

    if (workerCount > 0) {
      html += `
        <div style="
          position: absolute;
          bottom: 2%;
          background: var(--copper);
          color: var(--cream);
          padding: 2px 4px;
          border-radius: 3px;
          font-size: ${Math.min(widthPct, heightPct) * 0.2}px;
          font-weight: bold;
        ">
          ${workerCount} W
        </div>
      `;
    }

    // Pagoda indicator
    if (island.pagoda.floors.length > 0) {
      const floorCount = island.pagoda.floors.length;
      html += `
        <div style="
          position: absolute;
          top: 2%;
          right: 2%;
          background: var(--gold);
          color: #000;
          width: ${Math.min(widthPct, heightPct) * 0.3}px;
          height: ${Math.min(widthPct, heightPct) * 0.3}px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: bold;
          font-size: ${Math.min(widthPct, heightPct) * 0.2}px;
        ">
          ${floorCount}
        </div>
      `;
    }

    html += `</div>`;
  }

  html += `
      </div>
    </div>
  `;

  svgContainer.innerHTML = html;
}

// ---------------------------------------------------------------------------
// Island art, and the information drawn on top of it
//
// The `island_fancy_*` paintings are deliberately blank in the middle: unlike
// the old `island_small_1.png` family they have NOTHING printed on them — no
// VP value, no festival requirement, no pagoda reward, not even the size
// letter. Four images therefore cover every tile in the game, and everything
// the printed tiles used to say is drawn here at render time, read straight
// out of ISLAND_SIZES and the tile's own `reward` (R8). The numbers on the
// board can no longer drift from the numbers the engine scores.
//
// The layout each island gets:
//
//     ┌──────────────────────────────┐
//     │ (D·M)                  ┌───┐ │  name chip: island id + size
//     │                        │ 🏮3│ │  VP for each of your pieces (§8)
//     │      ▮▮▮ ★             ├───┤ │
//     │      👤👤👤   3/5      │⛩3+│ │  pagoda floors a festival needs (§5.4)
//     │                        ├───┤ │
//     │                        │ ⓸ │ │  reward for building a floor here (§5.2)
//     │                        └───┘ │
//     └──────────────────────────────┘
//
// Left/centre is live state (pagoda, Sōrin, workers, occupancy); the right
// rail is the tile's fixed spec. Start islands have no spec at all, so they
// get no rail and the whole plaza for their workers.
// ---------------------------------------------------------------------------

const ISLAND_ART = {
  start:  'images/island_fancy_start.png',
  small:  'images/island_fancy_small.png',
  medium: 'images/island_fancy_medium.png',
  large:  'images/island_fancy_large.png',
};

/**
 * How much bigger than its 3×3 block each painting is drawn. The art carries a
 * margin of open water around the shore; at 1.0 the shore sits well inside the
 * block and bridges appear to stop short of the land. Kept under 1.2 so the
 * overspill can never reach a neighbouring island — the tightest gap on either
 * board is a single grid cell.
 */
const ISLAND_ART_BLEED = 1.12;

function islandArtFor(island) {
  const size = island.tile ? island.tile.size : null;
  if (island.isStarter || !size) return ISLAND_ART.start;
  return ISLAND_ART[size] || ISLAND_ART.small;
}

/**
 * The pagoda-building reward (R8) as its own piece of art. Every reward the
 * two boards can actually deal has a painting: coins 1-4, recruit 2, and the
 * private-goal vessel. Anything else falls back to a text chip rather than a
 * broken image.
 */
function rewardArtFor(reward) {
  if (!reward) return null;
  switch (reward.type) {
    case 'coins':
      return reward.amount >= 1 && reward.amount <= 4
        ? `images/island_reward_coin_${reward.amount}.png`
        : null;
    case 'recruit':
      return reward.amount === 2 ? 'images/island_reward_recruit_2.png' : null;
    case 'privateGoal':
      return 'images/island_reward_goal_private.png';
    default:
      return null;
  }
}

/**
 * "4 coins" / "recruit 2 workers" / "draw a private goal" — for the tooltip.
 *
 * The recruit says WHERE, because R12 made the destination conditional: the
 * workers land here while there is room under the island's cap, and any that do
 * not fit go to a start island instead. A player deciding whether to spend the
 * floor needs that before they commit it, not after.
 */
function describeReward(reward) {
  if (!reward) return 'no reward';
  switch (reward.type) {
    case 'coins':       return `${reward.amount} coin${reward.amount === 1 ? '' : 's'}`;
    case 'recruit':     return `recruit ${reward.amount} worker${reward.amount === 1 ? '' : 's'}`
                          + ' (onto this island while it has room; any that do not fit go on a start island)';
    case 'privateGoal': return `draw ${reward.amount} private goal card${reward.amount === 1 ? '' : 's'}`;
    default:            return reward.type;
  }
}

/** Short text for a reward with no art, so a chip is never empty. */
function rewardShortText(reward) {
  if (!reward) return '';
  switch (reward.type) {
    case 'coins':       return `${reward.amount}c`;
    case 'recruit':     return `+${reward.amount}`;
    case 'privateGoal': return 'PG';
    default:            return '?';
  }
}

/**
 * Everything drawn on top of one island: the name chip, the spec rail, and the
 * plaza of live pieces. Positions are fractions of `sizePx` so the whole thing
 * scales with the board, and the geometry is inline while the look lives in
 * style.css.
 */
function renderIslandInfoHtml(gameState, island, sizePx) {
  const size = island.tile ? island.tile.size : null;
  const spec = size ? ISLAND_SIZES[size] : null;
  const px = fraction => `${(sizePx * fraction).toFixed(1)}px`;

  let html = '';

  // --- Name chip: which island this is, and how big --------------------------
  // Centred on the top edge, which is the one part of an island nothing else
  // ever reaches: the pagoda grows up the left, the spec rail owns the right,
  // and the workers hold the middle. A five-floor tower used to put its Sōrin
  // straight through a top-left chip.
  const sizeLetter = size ? size.charAt(0).toUpperCase() : null;
  const sizeName = size ? size.charAt(0).toUpperCase() + size.slice(1) : 'Start';
  const capText = spec ? `, room for ${spec.workerCap} workers` : ', no worker limit';
  html += `
    <div class="ff-island-chip ff-island-chip--name"
         title="${getIslandName(island.id)} (${island.id}) - ${sizeName} island${capText}"
         style="left: 50%; transform: translateX(-50%); top: ${px(0.025)};
                font-size: ${px(0.125)};
                padding: ${px(0.008)} ${px(0.055)}; border-radius: ${px(0.05)};">
      ${getIslandName(island.id)}${sizeLetter ? `<span class="ff-island-chip-size">${sizeLetter}</span>` : ''}
    </div>
  `;

  // --- Spec rail: what the old tile art used to print ------------------------
  if (spec) {
    const chip = 0.23;
    html += `
      <div class="ff-island-rail" style="
        right: ${px(0.025)}; top: 50%; transform: translateY(-50%);
        width: ${px(chip)}; gap: ${px(0.03)};
      ">
    `;

    // §8 — at a festival every piece you have here is worth this much. The
    // lantern art has a blank medallion, so the number sits inside it.
    html += `
      <div class="ff-island-spec" style="height: ${px(chip)}; border-radius: ${px(0.045)};"
           title="Festival scoring - ${spec.vpPerPiece} VP for each piece you have on this island">
        <img src="images/icons/vp.png" alt="" />
        <span class="ff-island-spec-value" style="font-size: ${px(0.115)}; top: 40%;">${spec.vpPerPiece}</span>
      </div>
    `;

    // §5.4 req. 1 — the pagoda height a festival needs here
    html += `
      <div class="ff-island-spec" style="height: ${px(chip)}; border-radius: ${px(0.045)};"
           title="A festival here needs a pagoda ${spec.minFestivalHeight} floor${spec.minFestivalHeight === 1 ? '' : 's'} high">
        <img src="images/icons/pagoda.png" alt="" />
        <span class="ff-island-spec-badge" style="font-size: ${px(0.1)};">${spec.minFestivalHeight}+</span>
      </div>
    `;

    // §5.2 / R8 — what you gain the moment you add a floor here
    const reward = island.tile ? island.tile.reward : null;
    const rewardArt = rewardArtFor(reward);
    html += `
      <div class="ff-island-spec ff-island-spec--reward" style="height: ${px(chip)}; border-radius: ${px(0.045)};"
           title="Build a pagoda floor here to gain: ${describeReward(reward)}">
        ${rewardArt
          ? `<img src="${rewardArt}" alt="" class="ff-island-spec-reward-art" />`
          : `<span class="ff-island-spec-value" style="font-size: ${px(0.11)}; top: 50%;">${rewardShortText(reward)}</span>`}
      </div>
    `;

    html += '</div>';
  }

  // --- Pagoda: a tower of floors up the left edge ---------------------------
  //
  // One pagoda icon per floor, tinted to whoever built it, stacked bottom to
  // top and overlapping like real roof tiers — so the tower literally grows
  // upward as the game goes on, and you can see at a glance who owns how much
  // of it. Always the left edge of every island, always growing from the same
  // baseline, so nothing it does can shift the workers or the spec rail.
  //
  // Only drawn once a floor exists: an island with no tower has no pagoda, and
  // twelve empty towers would be twelve things to read past.
  const floors = island.pagoda ? island.pagoda.floors : [];
  const sorinCapped = !!(island.pagoda && island.pagoda.sorinCapped);

  if (floors.length > 0) {
    // Height alone does not make a festival legal (§5.4 also wants bridges and
    // a worker of yours) so this says "tall enough", not "ready".
    const tallEnough = spec ? floors.length >= spec.minFestivalHeight : false;
    const heightState = sorinCapped
      ? 'ff-island-height--sealed'
      : (tallEnough ? 'ff-island-height--met' : '');
    const heightNote = sorinCapped
      ? 'sealed with a Sōrin - this island has already had its festival'
      : (spec
        ? (tallEnough
          ? `tall enough for a festival here (needs ${spec.minFestivalHeight})`
          : `${spec.minFestivalHeight - floors.length} more floor${spec.minFestivalHeight - floors.length === 1 ? '' : 's'} before a festival is possible here`)
        : '');

    const owners = floors
      .map(floor => gameState.players[floor.playerId].name)
      .join(', ');

    // The keyline that separates a floor from the art behind it. Scaled with
    // the island so it stays a visible edge on a big board and never swells
    // into a blob on a small one.
    const outlinePx = Math.max(1, sizePx * 0.009).toFixed(2);

    html += `
      <div class="ff-island-pagoda" style="
        left: ${px(0.02)}; bottom: ${px(0.05)}; width: ${px(0.20)};
        --floor-outline: ${outlinePx}px;
      " title="Pagoda: ${floors.length} floor${floors.length === 1 ? '' : 's'} (${owners}) - ${heightNote}">
    `;

    if (sorinCapped) {
      html += `<div class="ff-island-sorin" style="font-size: ${px(0.11)};">★</div>`;
    }

    // Top floor first in the DOM, so the stack is written the way it is read.
    // Each tier overlaps the one below it, and carries a higher z-index, so
    // the upper roofs sit in front exactly as they would on a real pagoda.
    for (let index = floors.length - 1; index >= 0; index--) {
      const player = gameState.players[floors[index].playerId];
      const isGroundFloor = index === 0;
      html += `
        <span class="ff-island-pagoda-floor"
              title="Floor ${index + 1} - ${player.name}"
              style="
                width: ${px(0.135)};
                height: ${px(0.18)};
                background-color: var(--player-${player.color});
                z-index: ${index + 2};
                ${isGroundFloor ? '' : `margin-bottom: ${px(-0.062)};`}
              "></span>
      `;
    }

    html += `
      <span class="ff-island-height ${heightState}" style="font-size: ${px(0.095)};">
        ${floors.length}
      </span>
    `;

    html += '</div>';
  }

  // --- Plaza: the workers standing on the island ----------------------------
  // The paintings all leave their middle clear, so the pieces land on open
  // ground. A soft vignette (no hard edge) lifts them off the stonework.
  // It clears the pagoda tower on the left and the spec rail on the right, so
  // a tower growing to five floors never pushes a worker out of place.
  const plazaLeft = spec ? 0.24 : 0.06;
  const plazaRight = spec ? 0.71 : 0.94;
  html += `
    <div class="ff-island-plaza" style="
      left: ${px(plazaLeft)}; top: ${px(0.24)};
      width: ${px(plazaRight - plazaLeft)}; height: ${px(0.64)};
      padding: ${px(0.02)};
    ">
  `;

  // Workers, wrapped to fill the plaza.
  //
  // Since R12 nothing can seat a worker past an island's cap, so the crowd is
  // bounded by the largest cap on the board. The meeples still shrink by
  // headcount rather than assuming a size, so a bigger cap — or a bug that does
  // overfill an island — shows every worker instead of quietly clipping some.
  const workerArray = [];
  for (const playerId in island.workers) {
    const count = island.workers[playerId] || 0;
    for (let i = 0; i < count; i++) workerArray.push(parseInt(playerId, 10));
  }

  const workerScale = workerArray.length <= 4 ? 0.155
    : (workerArray.length <= 6 ? 0.14
      : (workerArray.length <= 9 ? 0.115 : 0.095));

  html += `<div class="ff-island-workers" style="gap: ${px(0.012)};">`;
  for (const playerId of workerArray) {
    const player = gameState.players[playerId];
    html += `
      <img src="images/icons/worker_${player.color}.png"
           alt="${player.name} worker"
           title="${player.name}"
           class="ff-island-worker"
           style="width: ${px(workerScale)}; height: ${px(workerScale)};" />
    `;
  }
  html += '</div>';

  // How full the island is. Only worth saying once somebody is standing here —
  // an empty island is self-evidently empty, and a "0/6" on every tile is just
  // twelve more numbers to read past. The cap is in the name chip's tooltip.
  // Starter islands are uncapped (§5.3), so they show a plain count.
  const cap = spec ? spec.workerCap : null;
  if (workerArray.length > 0) {
    const full = cap !== null && workerArray.length >= cap;
    const over = cap !== null && workerArray.length > cap;
    // Over-cap should now be UNREACHABLE (R12 removed the one effect that could
    // overfill an island), so if it ever shows, say plainly that it is wrong
    // rather than explaining it away as the old pagoda reward did.
    const occupancyNote = cap
      ? (over
        ? `${workerArray.length} workers on an island with only ${cap} spaces - `
          + 'this should not be possible; please report it'
        : `${workerArray.length} of ${cap} worker spaces used (all players)`)
      : `${workerArray.length} workers - start islands have no limit`;
    html += `
      <div class="ff-island-occupancy ${full ? 'ff-island-occupancy--full' : ''}"
           style="font-size: ${px(0.095)}; padding: 0 ${px(0.03)}; border-radius: ${px(0.05)};"
           title="${occupancyNote}">
        ${workerArray.length}${cap ? `/${cap}` : ''}
      </div>
    `;
  }

  html += '</div>';

  return html;
}

// New simpler renderBoard using individual island images
function renderBoardSimple(gameState, svgContainer) {
  const board = gameState.board;
  const aspectRatio = board.gridWidth / board.gridHeight;

  // Get available space from the SVG container (actual layout dimensions, not viewport)
  const containerWidth = svgContainer.clientWidth;
  const containerHeight = svgContainer.clientHeight;

  // Calculate maximum cell size to fit grid into available space while keeping cells square
  const maxCellSizeByWidth = containerWidth / board.gridWidth;
  const maxCellSizeByHeight = containerHeight / board.gridHeight;
  const cellSizePixels = Math.min(maxCellSizeByWidth, maxCellSizeByHeight);

  // Calculate actual board dimensions in pixels
  const boardWidthPx = board.gridWidth * cellSizePixels;
  const boardHeightPx = board.gridHeight * cellSizePixels;

  // Create board container with pixel-based sizing
  // Use max-width/max-height to prevent overflow while targeting calculated size
  let html = `
    <div class="ff-board-background" style="
      background-color: var(--bg-dark);
      width: ${boardWidthPx}px;
      height: ${boardHeightPx}px;
      max-width: 100%;
      max-height: 100%;
      position: relative;
      margin: 0 auto;
      box-sizing: border-box;
      --cell-size: ${cellSizePixels}px;
    ">
  `;

  // Render water cells: explicit loop to ensure all grid cells are created
  let waterCellCount = 0;
  const debugCells = [];

  for (let y = 0; y < board.gridHeight; y++) {
    for (let x = 0; x < board.gridWidth; x++) {
      const xPx = x * cellSizePixels;
      const yPx = y * cellSizePixels;

      html += `
        <div style="
          position: absolute;
          left: ${xPx}px;
          top: ${yPx}px;
          width: ${cellSizePixels}px;
          height: ${cellSizePixels}px;
          background-image: url('images/water_pattern.png');
          background-size: ${cellSizePixels}px ${cellSizePixels}px;
          background-repeat: repeat;
          z-index: 0;
          pointer-events: none;
        "></div>
      `;

      waterCellCount++;

      // Track corner cells for debugging
      if ((x === 0 && y === 0) || (x === board.gridWidth - 1 && y === board.gridHeight - 1) ||
          (x === board.gridWidth - 2 && y === board.gridHeight - 2)) {
        debugCells.push({ x, y, xPx, yPx });
      }
    }
  }

  console.log(`[renderBoardSimple] Grid: ${board.gridWidth}×${board.gridHeight}, Expected: ${board.gridWidth * board.gridHeight} cells`);
  console.log(`[renderBoardSimple] Created: ${waterCellCount} water cells`);
  console.log(`[renderBoardSimple] Cell size: ${cellSizePixels.toFixed(2)}px, Board dims: ${boardWidthPx.toFixed(0)}×${boardHeightPx.toFixed(0)}px, Container: ${containerWidth}×${containerHeight}px`);
  console.log(`[renderBoardSimple] Debug - corner cells:`, debugCells);

  // Render island art: each island is 3×3 grid cells (square).
  //
  // The art is drawn slightly oversized (ISLAND_ART_BLEED) and centred on the
  // block, because each painting carries a margin of open water around its
  // shore. Oversizing lines the SHORE up with the 3×3 block instead of the
  // image edge, so bridges meet land rather than stopping in the sea.
  for (const islandDef of board.islands) {
    const island = gameState.islands[islandDef.id];
    const sizePx = ISLAND_GRID_SIZE * cellSizePixels;
    const artPx = sizePx * ISLAND_ART_BLEED;
    const bleedPx = (artPx - sizePx) / 2;
    const xPx = island.x * cellSizePixels - bleedPx;
    const yPx = island.y * cellSizePixels - bleedPx;

    html += `
      <img class="ff-island-art"
           src="${islandArtFor(island)}"
           alt="${getIslandName(island.id)}"
           style="
             left: ${xPx}px;
             top: ${yPx}px;
             width: ${artPx}px;
             height: ${artPx}px;
             filter: drop-shadow(0 ${(cellSizePixels * 0.05).toFixed(1)}px ${(cellSizePixels * 0.12).toFixed(1)}px rgba(2, 12, 28, 0.55));
           " />
    `;
  }

  // Render water reward tiles: each occupies 1 grid cell with 80% scaled icon centered.
  //
  // A reward is collected the moment a bridge segment lands on its cell (§5.1) and can
  // never be collected again, so once that happens the icon is spent and only clutters
  // the map — the bridge is drawn over the same cell anyway. Skip any reward whose cell
  // now carries a bridge. Same `"x,y"` key convention as the occupancy check used by the
  // bridge-path tracer below.
  const bridgedCells = new Set();
  for (const bridge of gameState.bridges) {
    for (const cell of bridge.cells || []) {
      bridgedCells.add(`${cell.x},${cell.y}`);
    }
  }

  const iconScale = 0.8;
  const iconOffset = (1 - iconScale) / 2; // 10% margin on each side
  for (const waterBonus of board.waterBonuses) {
    if (bridgedCells.has(`${waterBonus.x},${waterBonus.y}`)) continue;

    const xPx = waterBonus.x * cellSizePixels;
    const yPx = waterBonus.y * cellSizePixels;
    const iconSizePx = cellSizePixels * iconScale;
    const iconOffsetPx = cellSizePixels * iconOffset;

    const tile = getWaterRewardTile(board.name, waterBonus.type);
    if (tile && tile.image) {
      const imagePath = `images/${tile.image}`;
      html += `
        <img src="${imagePath}"
             alt="${waterBonus.type}"
             data-reward-type="${waterBonus.type}"
             style="
               position: absolute;
               left: ${xPx + iconOffsetPx}px;
               top: ${yPx + iconOffsetPx}px;
               width: ${iconSizePx}px;
               height: ${iconSizePx}px;
               object-fit: contain;
               object-position: center;
               pointer-events: none;
               image-rendering: auto;
               z-index: 0;
             " />
      `;
    }
  }

  // Render interactive overlays
  html += `<div class="ff-board-overlay" style="z-index: 2;">`;

  const currentActionMode = getActionModeInfo();
  const modeInfoDiv = document.getElementById('actionModeInfo');
  const actionModeData = modeInfoDiv ? JSON.parse(modeInfoDiv.dataset.actionModeData || '{}') : {};
  const move3Data = currentActionMode === 'move3' ? readModeData('move3Data') : {};
  const recruitData = currentActionMode === 'recruit' ? readModeData('recruitData') : {};

  // Determine which islands are selectable (especially for bridge mode with source selected)
  let selectableIslands = new Set();
  let islandsWithWorkers = new Set();
  // Islands that are NOT legal targets but are still worth a click, because the
  // player deserves to be told why rather than have the click do nothing (B4).
  let illegalIslands = new Set();
  let sourceIsland = null;

  const currentPlayer = gameState.players[gameState.currentPlayerIndex];

  if (currentActionMode === 'bridge' && actionModeData.fromIslandId) {
    // Bridge mode: source island selected - show adjacent islands
    sourceIsland = actionModeData.fromIslandId;
    const adjacentIslands = getAdjacentIslands(gameState, sourceIsland);
    selectableIslands = new Set(adjacentIslands);
  } else if (currentActionMode === 'bridge') {
    // Bridge mode: waiting for source island — the islands you stand on. Mint,
    // because this is a "start from one of yours" pick, not a placement.
    //
    // Standing there is not the same as being able to build from there: an
    // island whose every route out is priced beyond you (or already carries its
    // three bridges) is marked illegal instead, the way pagoda and festival mark
    // theirs. It stays clickable and says why — but it no longer looks like a
    // live choice that then refuses at the next click.
    for (const islandDef of board.islands) {
      const workerCount = gameState.islands[islandDef.id].workers[currentPlayer.id] || 0;
      if (workerCount === 0) continue;
      if (getBridgeIslandReason(gameState, islandDef.id, currentPlayer.id)) {
        illegalIslands.add(islandDef.id);
      } else {
        selectableIslands.add(islandDef.id);
        islandsWithWorkers.add(islandDef.id);
      }
    }
  } else if (currentActionMode === 'move3') {
    if (move3Data.sourceIslandId) {
      // Worker picked: the source stays clickable (click again to deselect) and
      // every affordable, non-full destination lights up with its toll
      sourceIsland = move3Data.sourceIslandId;
      selectableIslands.add(sourceIsland);
      for (const islandId in (move3Data.destinations || {})) {
        selectableIslands.add(islandId);
      }
    } else {
      // No worker picked yet: highlight islands where we still have one
      for (const islandId in (move3Data.sources || {})) {
        selectableIslands.add(islandId);
        islandsWithWorkers.add(islandId);
      }
    }
  } else if (currentActionMode === 'recruit') {
    // A recruit is a PLACEMENT — lime, the same as building. Mint here read as
    // "your workers are here", which is exactly the leftover-highlight
    // impression the recruit prompt has to avoid.
    for (const islandId of (recruitData.legalIslands || [])) {
      selectableIslands.add(islandId);
    }
  } else if (currentActionMode === 'pagoda') {
    // Only islands where a floor can ACTUALLY go light up (§5.2: your worker
    // must stand there, height < 5, no Sōrin, never a starter). An island you
    // are standing on but cannot build on is marked illegal, so the click
    // explains itself; the rest simply stay dark.
    for (const islandDef of board.islands) {
      const islandState = gameState.islands[islandDef.id];
      const blocked = getPagodaBlockReason(gameState, islandDef.id, currentPlayer.id);
      if (!blocked) {
        selectableIslands.add(islandDef.id);
      } else if ((islandState.workers[currentPlayer.id] || 0) > 0) {
        illegalIslands.add(islandDef.id);
      }
    }
  } else if (currentActionMode === 'festival') {
    // Every non-starter island is a candidate; islands that fail one of the
    // three §5.4 requirements are marked illegal and explain themselves on click.
    for (const islandDef of board.islands) {
      const blocked = getFestivalBlockReason(gameState, islandDef.id, currentPlayer.id);
      if (blocked) {
        illegalIslands.add(islandDef.id);
      } else {
        selectableIslands.add(islandDef.id);
      }
    }
  }
  // Every other mode (publicGoal, privateGoal, fish, bridgeMovement) is
  // driven from a panel, not from the board — deliberately no island targets.

  // Piece sizes are worked out per island inside renderIslandInfoHtml(), as
  // fractions of the island's own size, so everything scales with the board.
  for (const islandDef of board.islands) {
    const island = gameState.islands[islandDef.id];
    const xPx = island.x * cellSizePixels;
    const yPx = island.y * cellSizePixels;
    const sizePx = ISLAND_GRID_SIZE * cellSizePixels;

    let islandClass = '';
    // Barred or shoved into the background by the action currently being taken.
    // The festival halo stands down on these: an island the open choice has
    // just pushed away should not also be the brightest thing on the map.
    let pushedBack = false;
    if (selectableIslands.has(island.id)) {
      if (islandsWithWorkers.has(island.id)) {
        islandClass = 'ff-island-overlay--has-worker';
      } else {
        islandClass = 'ff-island-overlay--selectable';
      }
    } else if (illegalIslands.has(island.id)) {
      islandClass = 'ff-island-overlay--illegal';
      pushedBack = true;
    } else if ((selectableIslands.size > 0 || illegalIslands.size > 0) && sourceIsland !== island.id) {
      // While a choice is open, islands that take no part in it sink into the
      // night — contrast does as much work as the highlight itself.
      islandClass = 'ff-island-overlay--dimmed';
      pushedBack = true;
    }
    if (sourceIsland === island.id) {
      islandClass += ' ff-island-overlay--source';
    }

    // A festival could be called here right now, by SOMEBODY — not necessarily
    // by the player on turn, and not necessarily this turn. That makes it an
    // ambient state rather than a prompt, so it is drawn as a slow outer halo on
    // a pseudo-element: the action modes paint their own rings on the overlay's
    // box-shadow, and a festival island that is also a legal target has to be
    // able to wear both at once.
    if (!pushedBack && getFestivalCallers(gameState, island.id).length > 0) {
      islandClass += ' ff-island-overlay--festival-ready';
    }

    const clickable = selectableIslands.has(island.id) || illegalIslands.has(island.id);

    // Hovering the island reports the state of its festival. The plaza and the
    // meeples standing on it are `pointer-events: none`, so the middle of every
    // island falls through to this overlay; the chips that DO take the mouse
    // (name, spec rail, pagoda) keep their own more specific tooltips.
    const festivalReport = getFestivalReport(gameState, island.id);

    html += `
      <div class="ff-island-overlay ${islandClass}" data-island-id="${island.id}"
           title="${festivalReport}" style="
        position: absolute;
        left: ${xPx}px;
        top: ${yPx}px;
        width: ${sizePx}px;
        height: ${sizePx}px;
        cursor: ${clickable ? 'pointer' : 'default'};
      ">
    `;

    // Move 3 overlays: toll on each reachable destination, a marker on islands
    // that can be crossed but not stopped on, and the queued worker movements
    if (currentActionMode === 'move3') {
      const destination = (move3Data.destinations || {})[island.id];
      const blocked = (move3Data.blocked || {})[island.id];

      if (island.id === move3Data.sourceIslandId) {
        html += `<div class="ff-move-badge ff-move-badge--source">MOVING FROM</div>`;
      } else if (destination) {
        const costClass = destination.cost === 0 ? 'ff-move-badge--free' : 'ff-move-badge--toll';
        html += `<div class="ff-move-badge ${costClass}" data-toll="${destination.cost}">${describeToll(destination.cost).toUpperCase()}</div>`;
      } else if (blocked) {
        const label = blocked.reason === 'full'
          ? `FULL (${blocked.cap})`
          : `${describeToll(blocked.cost).toUpperCase()} - CAN'T AFFORD`;
        html += `<div class="ff-move-badge ff-move-badge--blocked" data-blocked="${blocked.reason}">${label}</div>`;
      }

    }

    // Name chip, spec rail and the plaza of live pieces — everything the old
    // printed tile art used to carry, now drawn over the blank `fancy` art.
    html += renderIslandInfoHtml(gameState, island, sizePx);

    html += `</div>`;
  }

  // Render bridge cells with icons. The art is a horizontal arch, so a bridge
  // running north-south is turned a quarter turn to actually span its water.
  for (const bridge of gameState.bridges) {
    const player = gameState.players[bridge.ownerId];
    const cells = bridge.cells || [];

    // Get color tint filter for this player
    const tintFilter = getPlayerColorTintFilter(player.color);
    const rotation = isVerticalBridge(gameState, bridge) ? 'transform: rotate(90deg);' : '';

    for (const cell of cells) {
      const xPx = cell.x * cellSizePixels;
      const yPx = cell.y * cellSizePixels;

      html += `
        <img src="images/bridge.png"
             alt="Bridge cell"
             style="
               position: absolute;
               left: ${xPx}px;
               top: ${yPx}px;
               width: ${cellSizePixels}px;
               height: ${cellSizePixels}px;
               object-fit: contain;
               object-position: center;
               pointer-events: none;
               z-index: 2;
               filter: ${tintFilter};
               ${rotation}
             " />
      `;
    }
  }

  // Render starting locations for bridge mode
  if (currentActionMode === 'bridge' && actionModeData.fromIslandId) {
    const sourceIsland = board.islands.find(i => i.id === actionModeData.fromIslandId);
    if (sourceIsland) {
      const startingLocations = getStartingLocations(sourceIsland);

      for (const loc of startingLocations) {
        const route = describeStartingLocation(gameState, actionModeData.fromIslandId, loc);
        if (!route.legal) continue; // No bridge can run this way at all

        const xPx = loc.x * cellSizePixels + cellSizePixels * 0.5;
        const yPx = loc.y * cellSizePixels + cellSizePixels * 0.5;

        const locSizePx = cellSizePixels * 0.6;
        // The marker previews the bridge it would start, so it faces the way
        // that bridge will run: top/bottom edges send it north-south.
        const locRotation = (loc.side === 'top' || loc.side === 'bottom')
          ? 'transform: rotate(90deg);'
          : '';
        const priceLabel = `${route.cost} coin${route.cost === 1 ? '' : 's'}`;
        html += `
          <div class="ff-starting-location ${route.affordable ? '' : 'ff-starting-location--unaffordable'}"
               data-location-index="${startingLocations.indexOf(loc)}"
               data-affordable="${route.affordable ? '1' : '0'}"
               title="${route.affordable
                 ? `Build a bridge to ${getIslandName(route.destination)} - ${priceLabel} and ${route.cost} bridge token${route.cost === 1 ? '' : 's'}`
                 : route.reason}"
               style="
                 position: absolute;
                 left: ${xPx - locSizePx / 2}px;
                 top: ${yPx - locSizePx / 2}px;
                 width: ${locSizePx}px;
                 height: ${locSizePx}px;
                 cursor: pointer;
                 z-index: 10;
                 display: flex;
                 align-items: center;
                 justify-content: center;
                 ${route.affordable ? 'animation: ff-pulse-bridge 1.5s ease-in-out infinite;' : ''}
               ">
            <img src="images/bridge.png"
                 alt="Bridge starting location"
                 style="
                   width: 100%;
                   height: 100%;
                   object-fit: contain;
                   filter: drop-shadow(0 0 4px rgba(255, 200, 0, 0.8));
                   ${locRotation}
                 " />
            <span class="ff-starting-location-cost">${route.cost}</span>
          </div>
        `;
      }
    }
  }

  // Render bridge movement dialog
  const actionModeInfoDiv = document.getElementById('actionModeInfo');
  const bridgeMovementData = actionModeInfoDiv ? JSON.parse(actionModeInfoDiv?.dataset.bridgeMovementData || '{}') : {};
  if (currentActionMode === 'bridgeMovement' && bridgeMovementData.fromIslandId && bridgeMovementData.toIslandId) {
    const fromIsland = gameState.islands[bridgeMovementData.fromIslandId];
    const toIsland = gameState.islands[bridgeMovementData.toIslandId];
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];

    const baseFromWorkerCount = fromIsland?.workers?.[currentPlayer.id] || 0;
    const baseToWorkerCount = toIsland?.workers?.[currentPlayer.id] || 0;
    const moveFromToCount = bridgeMovementData.fromToCount || 0;
    const moveToFromCount = bridgeMovementData.toFromCount || 0;

    // Calculate updated worker counts based on movements
    const fromWorkerCount = baseFromWorkerCount - moveFromToCount + moveToFromCount;
    const toWorkerCount = baseToWorkerCount + moveFromToCount - moveToFromCount;

    // The cap counts EVERY player's workers (§5.3), so the mover's own count
    // above cannot answer "is there room". Both totals are projected through
    // the movements queued so far, since none of them are on the board yet.
    const fromCap = getIslandWorkerCap(gameState, bridgeMovementData.fromIslandId);
    const toCap = getIslandWorkerCap(gameState, bridgeMovementData.toIslandId);
    const netFromTo = moveFromToCount - moveToFromCount;
    const fromTotal = (fromIsland ? countAllWorkersOnIsland(fromIsland) : 0) - netFromTo;
    const toTotal = (toIsland ? countAllWorkersOnIsland(toIsland) : 0) + netFromTo;

    // An arrow that would break the cap is shown disabled rather than left
    // live and silently ignored - the player has to be able to see that the
    // island is full, not discover it by clicking.
    const fromToBlocked = fromWorkerCount <= 0 || (toCap !== null && toTotal >= toCap);
    const toFromBlocked = toWorkerCount <= 0 || (fromCap !== null && fromTotal >= fromCap);

    const occupancy = (total, cap) => cap === null
      ? 'no worker limit'
      : `${total}/${cap} spaces used (all players)`;
    const arrowTitle = (blocked, sourceEmpty, destId, destCap) => {
      if (!blocked) return 'Move one worker across the bridge';
      if (sourceEmpty) return 'No worker left to move';
      return `${getIslandName(destId)} is full - ${destCap} spaces, counting every player's workers`;
    };
    const arrowStyle = blocked => blocked
      ? 'opacity: 0.35; cursor: not-allowed;'
      : 'cursor: pointer;';

    // Calculate dialog position (center it on the board)
    const dialogWidth = 400;
    const dialogHeight = 310;   // room for the "spaces used" line under each island
    const dialogLeft = (boardWidthPx - dialogWidth) / 2;
    const dialogTop = (boardHeightPx - dialogHeight) / 2;

    html += `
      <div style="
        position: absolute;
        left: ${dialogLeft}px;
        top: ${dialogTop}px;
        width: ${dialogWidth}px;
        height: ${dialogHeight}px;
        background: var(--bg-card);
        border: 2px solid var(--copper);
        border-radius: 8px;
        padding: 20px;
        box-sizing: border-box;
        z-index: 100;
        display: flex;
        flex-direction: column;
        gap: 15px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.5);
      ">
        <div style="text-align: center; color: var(--copper); font-weight: bold; font-size: 16px;">Move Workers Across Bridge</div>

        <div style="display: flex; gap: 30px; align-items: center; justify-content: space-around;">
          <!-- From island -->
          <div style="text-align: center;">
            <div style="color: var(--text); font-weight: bold; margin-bottom: 15px; font-size: 14px;">${getIslandName(bridgeMovementData.fromIslandId)}</div>
            <div style="background: var(--bg-dark); padding: 15px 20px; border-radius: 4px; border: 1px solid var(--copper); min-width: 80px;">
              <div style="color: var(--cream); font-size: 24px; font-weight: bold;">${fromWorkerCount}</div>
              <div style="color: var(--copper); font-size: 11px; margin-top: 5px;">Your workers</div>
            </div>
            <div style="color: var(--copper); font-size: 10px; margin-top: 6px;"
                 title="Island worker limit counts every player's workers">${occupancy(fromTotal, fromCap)}</div>
          </div>

          <!-- Movement controls -->
          <div style="display: flex; flex-direction: column; gap: 25px; align-items: center;">
            <!-- From → To -->
            <button class="ff-movement-btn" data-direction="fromTo" ${fromToBlocked ? 'disabled' : ''}
                    title="${arrowTitle(fromToBlocked, fromWorkerCount <= 0, bridgeMovementData.toIslandId, toCap)}"
                    style="width: 40px; height: 40px; padding: 0; border: 2px solid var(--copper); background: var(--bg-dark); color: var(--copper); border-radius: 4px; font-size: 20px; font-weight: bold; ${arrowStyle(fromToBlocked)}">→</button>
            <!-- To → From -->
            <button class="ff-movement-btn" data-direction="toFrom" ${toFromBlocked ? 'disabled' : ''}
                    title="${arrowTitle(toFromBlocked, toWorkerCount <= 0, bridgeMovementData.fromIslandId, fromCap)}"
                    style="width: 40px; height: 40px; padding: 0; border: 2px solid var(--copper); background: var(--bg-dark); color: var(--copper); border-radius: 4px; font-size: 20px; font-weight: bold; ${arrowStyle(toFromBlocked)}">←</button>
          </div>

          <!-- To island -->
          <div style="text-align: center;">
            <div style="color: var(--text); font-weight: bold; margin-bottom: 15px; font-size: 14px;">${getIslandName(bridgeMovementData.toIslandId)}</div>
            <div style="background: var(--bg-dark); padding: 15px 20px; border-radius: 4px; border: 1px solid var(--copper); min-width: 80px;">
              <div style="color: var(--cream); font-size: 24px; font-weight: bold;">${toWorkerCount}</div>
              <div style="color: var(--copper); font-size: 11px; margin-top: 5px;">Your workers</div>
            </div>
            <div style="color: var(--copper); font-size: 10px; margin-top: 6px;"
                 title="Island worker limit counts every player's workers">${occupancy(toTotal, toCap)}</div>
          </div>
        </div>

        <button id="bridgeMovementConfirm" style="align-self: center; padding: 8px 20px; border: 1px solid var(--copper); background: var(--bg-dark); color: var(--copper); cursor: pointer; border-radius: 4px; font-weight: bold;">Confirm</button>
      </div>
    `;
  }

  html += `</div></div>`;

  svgContainer.innerHTML = html;

  // Attach island overlay click handlers
  if (currentActionMode && svgContainer._onPlayerAction) {
    svgContainer.querySelectorAll(
      '.ff-island-overlay--selectable, .ff-island-overlay--has-worker, .ff-island-overlay--illegal'
    ).forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        const islandId = e.currentTarget.dataset.islandId;
        svgContainer._onPlayerAction({
          type: 'selectIsland',
          islandId: islandId,
        });
      });
    });
  }

  // Attach starting location click handlers
  if (currentActionMode === 'bridge' && actionModeData.fromIslandId && svgContainer._onPlayerAction) {
    const locElements = svgContainer.querySelectorAll('.ff-starting-location');
    locElements.forEach(loc => {
      loc.addEventListener('click', (e) => {
        const sourceIsland = board.islands.find(i => i.id === actionModeData.fromIslandId);
        const startingLocations = getStartingLocations(sourceIsland);
        const locIndex = parseInt(e.currentTarget.dataset.locationIndex);
        const startingLocation = startingLocations[locIndex];

        // A route the player cannot pay for is still shown, so clicking it has
        // to say why rather than do nothing (B4). The engine would refuse it
        // anyway; this just names the shortfall instead of throwing.
        //
        // The alert used to be the end of it, which made this the dead end the
        // Cancel button now exists for. It is also reported: a refusal the
        // player SAW is invisible in a bug report unless it is written down.
        if (e.currentTarget.dataset.affordable === '0') {
          const route = describeStartingLocation(
            gameState, actionModeData.fromIslandId, startingLocation);
          svgContainer._onPlayerAction({
            type: 'bridgeRouteRefused',
            fromIslandId: actionModeData.fromIslandId,
            destination: route.destination,
            reason: route.reason,
          });
          return;
        }

        svgContainer._onPlayerAction({
          type: 'selectStartingLocation',
          startingLocation: startingLocation,
        });
      });
    });
  }

  // Attach bridge movement dialog handlers
  if (currentActionMode === 'bridgeMovement' && svgContainer._onPlayerAction) {
    // Movement adjustment buttons
    svgContainer.querySelectorAll('.ff-movement-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const direction = e.currentTarget.dataset.direction;
        svgContainer._onPlayerAction({
          type: 'bridgeMovementAdjust',
          direction: direction,
          delta: 1
        });
      });
    });

    // Confirm button
    const confirmBtn = svgContainer.querySelector('#bridgeMovementConfirm');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => {
        svgContainer._onPlayerAction({
          type: 'bridgeMovementConfirm'
        });
      });
    }
  }
}

/**
 * Every island `islandId` has a board connection to.
 *
 * B10: deliberately independent of what is already built. Up to 3 bridges may
 * share a connection, so a neighbour stays a legal bridge target while free
 * lanes remain — `describeStartingLocation()` below is what rules a lane out,
 * by checking that specific starting cell and its path, not the connection.
 */
function getAdjacentIslands(gameState, islandId) {
  const adjacent = [];
  for (const connection of gameState.board.connections) {
    if (connection.from === islandId) {
      adjacent.push(connection.to);
    } else if (connection.to === islandId) {
      adjacent.push(connection.from);
    }
  }
  return adjacent;
}

/**
 * Does this bridge run north-south? Two cells settle it outright; a one-cell
 * bridge has to ask the connection, since a single cell has no direction of
 * its own.
 *
 * Islands are NOT axis-aligned on these boards — A (0,5) and B (1,9) are joined
 * by a vertical connection despite sitting a column apart — so comparing the
 * anchors' x is wrong. What makes a connection vertical is that the two 3×3
 * footprints do not overlap vertically: one island is wholly above the other.
 *
 * Anything unresolvable is treated as horizontal, the art's own orientation, so
 * an unknown bridge draws exactly as it always did.
 */
function isVerticalBridge(gameState, bridge) {
  const cells = bridge.cells || [];
  if (cells.length >= 2) {
    return cells[0].x === cells[1].x;
  }

  const conn = (gameState.board.connections || []).find(c => c.id === bridge.connectionId);
  if (!conn) return false;

  const from = gameState.islands[conn.from];
  const to = gameState.islands[conn.to];
  if (!from || !to) return false;

  return from.y + ISLAND_GRID_SIZE <= to.y || to.y + ISLAND_GRID_SIZE <= from.y;
}

function getStartingLocations(island) {
  // Return 12 possible starting locations around a 3x3 island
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

/**
 * What would happen if a bridge started from this edge cell?
 *
 * Returns { legal, affordable, cost, destination, reason }.
 *
 * The two halves are deliberately separate. A route is LEGAL when the board
 * allows a bridge there at all — it runs in a straight line to a connected
 * neighbour and no existing bridge is in the way. Whether the player can pay
 * for it is a different question, and it used to be folded into the same
 * boolean: one cell short of the price and the marker simply vanished, with
 * nothing to say why. That reads as a missing feature rather than a shortfall.
 * Every legal route is now drawn; an unaffordable one is drawn dimmed and says
 * what it would cost. Same reasoning as the --illegal island state (B4): the
 * player deserves the reason rather than a click that does nothing.
 *
 * B10: note what is NOT checked — whether the connection already carries a
 * bridge. Up to 3 may share one, so a second and third lane are offered as
 * long as their own cells are clear. The engine rejects the 4th.
 */
function describeStartingLocation(gameState, sourceIslandId, startingLocation,
                                  playerId = gameState.currentPlayerIndex) {
  const NOT_A_ROUTE = {
    legal: false, affordable: false, cost: 0, destination: null, reason: null,
    connectionId: null, hasWorker: false, withinBridgeLimit: false,
  };
  const sourceIsland = gameState.board.islands.find(i => i.id === sourceIslandId);
  if (!sourceIsland) return NOT_A_ROUTE;

  const currentPlayer = gameState.players[playerId];
  if (!currentPlayer) return NOT_A_ROUTE;
  const { x, y, side } = startingLocation;
  const directions = {
    top: { dx: 0, dy: -1 },
    bottom: { dx: 0, dy: 1 },
    left: { dx: -1, dy: 0 },
    right: { dx: 1, dy: 0 },
  };

  // Check if this starting location is already used by another bridge
  for (const bridge of gameState.bridges) {
    if (bridge.cells && bridge.cells.length > 0) {
      const firstCell = bridge.cells[0];
      if (firstCell.x === x && firstCell.y === y) {
        return NOT_A_ROUTE; // Starting location already in use
      }
    }
  }

  const { dx, dy } = directions[side];
  let currentX = x;
  let currentY = y;

  // Build set of all occupied bridge cells
  const occupiedCells = new Set();
  for (const bridge of gameState.bridges) {
    if (bridge.cells) {
      for (const cell of bridge.cells) {
        occupiedCells.add(`${cell.x},${cell.y}`);
      }
    }
  }

  // Calculate path to determine cost
  const pathCells = [];
  pathCells.push({ x: currentX, y: currentY }); // Starting location

  // Trace until we hit an island
  const visited = new Set();
  visited.add(`${currentX},${currentY}`);
  let reachesIsland = false;
  let foundConnection = null;
  let destination = null;

  while (true) {
    currentX += dx;
    currentY += dy;

    const key = `${currentX},${currentY}`;
    if (visited.has(key)) break;
    visited.add(key);

    // Check if this cell is blocked by an existing bridge
    if (occupiedCells.has(key)) {
      return NOT_A_ROUTE; // Path is blocked
    }

    // The FIRST island this line meets is where the bridge ends, full stop.
    //
    // This used to only stop on an island the source is CONNECTED to, and walk
    // straight through any other island in the way. That made the renderer
    // offer starting cells whose bridge tunnelled under an intervening island
    // to reach a connected one beyond it — and it disagreed with main.js's
    // findDestinationIslandFromStartingLocation(), which always stopped at the
    // first island, so those cells resolved to a connection that did not exist
    // and the click died in an alert. A bridge is a straight run of open water
    // between two neighbours; land ends it, whoever owns that land.
    for (const island of gameState.board.islands) {
      const { x: ix, y: iy } = island;
      if (currentX >= ix && currentX < ix + 3 && currentY >= iy && currentY < iy + 3) {
        if (island.id !== sourceIslandId) {
          reachesIsland = true;
          destination = island.id;
          // ...and it is only a legal bridge if the board says these two
          // islands are neighbours.
          foundConnection = gameState.board.connections.find(
            c => (c.from === sourceIslandId && c.to === island.id) ||
                 (c.from === island.id && c.to === sourceIslandId)
          ) || null;
          break;
        }
      }
    }

    if (reachesIsland) break; // Stop before entering the destination island

    // Add this cell to path
    pathCells.push({ x: currentX, y: currentY });

    // Stop if we're way out of bounds
    if (Math.abs(currentX) > 50 || Math.abs(currentY) > 50) break;
  }

  if (!foundConnection) return NOT_A_ROUTE;

  // The route exists. Everything from here is a rule the ENGINE also enforces,
  // in buildBridge()'s own order — a marker offered here that buildBridge()
  // then throws on is the whole "I clicked it and got an error" complaint, so
  // each check names its shortfall instead of leaving the route looking free.
  const cost = pathCells.length;

  // §5.1 — a bridge must start or end on an island where you have a worker.
  const hasWorker = (gameState.islands[sourceIslandId]?.workers[playerId] || 0) > 0
    || (gameState.islands[destination]?.workers[playerId] || 0) > 0;

  // B10 (§5.1) — at most three bridges may share one island pair, whatever the
  // geometry leaves free.
  const bridgesHere = gameState.bridges
    .filter(b => b.connectionId === foundConnection.id).length;
  const withinBridgeLimit = bridgesHere < MAX_BRIDGES_PER_CONNECTION;

  let reason = null;
  if (!hasWorker) {
    reason = `You have no worker on ${getIslandName(sourceIslandId)} or `
      + `${getIslandName(destination)} - a bridge must start or end where you stand.`;
  } else if (!withinBridgeLimit) {
    reason = `${getIslandName(sourceIslandId)} and ${getIslandName(destination)} already carry `
      + `the maximum of ${MAX_BRIDGES_PER_CONNECTION} bridges between them.`;
  } else if (currentPlayer.bridgeTokensRemaining < cost) {
    reason = `${getIslandName(destination)} is ${cost} water space${cost === 1 ? '' : 's'} away - `
      + `that needs ${cost} bridge token${cost === 1 ? '' : 's'} and you have `
      + `${currentPlayer.bridgeTokensRemaining}.`;
  } else if (currentPlayer.coins < cost) {
    reason = `${getIslandName(destination)} is ${cost} water space${cost === 1 ? '' : 's'} away - `
      + `that costs ${cost} coin${cost === 1 ? '' : 's'} and you have ${currentPlayer.coins}.`;
  }

  return {
    legal: true,
    affordable: reason === null,
    cost,
    destination,
    reason,
    connectionId: foundConnection.id,
    hasWorker,
    withinBridgeLimit,
  };
}

/**
 * Why `playerId` cannot start a bridge from `islandId` right now, as a sentence
 * they can act on — or null if at least one route off that island can be built
 * and paid for.
 *
 * Built out of exactly the routes the renderer draws markers for, so the check
 * and the board can never disagree: if this returns null there is a pulsing
 * marker to click, and if it returns a sentence there is not.
 */
export function getBridgeIslandReason(gameState, islandId, playerId) {
  const island = gameState.board.islands.find(i => i.id === islandId);
  const name = getIslandName(islandId);
  if (!island) return `${name} is not an island on this board.`;

  const routes = getStartingLocations(island)
    .map(loc => describeStartingLocation(gameState, islandId, loc, playerId))
    .filter(route => route.legal);

  if (routes.some(route => route.affordable)) return null;

  if (routes.length === 0) {
    return `No bridge can run from ${name} - every straight route to a neighbour is `
      + 'already occupied by a bridge.';
  }

  // Every route is blocked for a reason. Name the CHEAPEST one: it is the route
  // the player is closest to being able to build.
  return routes.reduce((best, route) => (route.cost < best.cost ? route : best)).reason;
}

/**
 * Why this player cannot build ANY bridge right now, or null if at least one
 * route on the board is legal and affordable for them.
 *
 * The per-island half of the bridge check only — like getFestivalIslandReason()
 * it knows nothing about whether the turn's main action is spent, so the Lucky
 * Fish panel (which buys an EXTRA main action) can reuse it.
 */
export function getBridgeBlockReason(gameState, playerId) {
  const player = gameState.players[playerId];
  const routes = [];

  for (const def of gameState.board.islands) {
    for (const loc of getStartingLocations(def)) {
      const route = describeStartingLocation(gameState, def.id, loc, playerId);
      if (!route.legal) continue;
      if (route.affordable) return null;
      routes.push(route);
    }
  }

  if (routes.length === 0) {
    return 'No bridge can be built - every straight route between neighbouring islands is '
      + 'already occupied';
  }

  const reachable = routes.filter(route => route.hasWorker && route.withinBridgeLimit);
  if (reachable.length === 0) {
    return 'No bridge can start or end where you have a worker - move a worker first';
  }

  // Only price is left, and the number is the whole answer, so quote the
  // cheapest bridge on the board rather than a vague "you cannot build".
  const cheapest = reachable.reduce((best, route) => (route.cost < best.cost ? route : best));
  if (player.bridgeTokensRemaining < cheapest.cost) {
    return `Not enough bridge tokens - the cheapest bridge you could build needs `
      + `${cheapest.cost} and you have ${player.bridgeTokensRemaining}`;
  }
  return `Not enough coins - the cheapest bridge you could build costs ${cheapest.cost} `
    + `coin${cheapest.cost === 1 ? '' : 's'} and you have ${player.coins}`;
}

/**
 * The badge next to a player's name: who is playing that seat.
 *
 * The difficulty names match the setup screen's buttons ("Easy Bot" / "Hard
 * Bot") so the badge answers the question the setup screen asked. Anything
 * other than 'easy' is the heuristic bot — that is exactly the split
 * autoPlayGame() makes when it picks which bot to run.
 */
function describeSeat(player) {
  if (player.isHuman) {
    return { kind: 'human', label: 'Human', title: 'Played by a person' };
  }
  if (player.aiDifficulty === 'easy' || player.aiDifficulty === 'spectator') {
    return { kind: 'easy', label: 'Easy Bot', title: 'AI opponent - plays random legal moves' };
  }
  return { kind: 'hard', label: 'Hard Bot', title: 'AI opponent - weighs each move before playing' };
}

function renderLeftPanel(gameState, container) {
  // Whose turn it is and what they have left is carried by the action column;
  // this column is purely the players' running totals.
  let html = '<h3 class="ff-column-title">Players</h3><div class="ff-column-body">';

  for (const player of gameState.players) {
    const isActive = player.id === gameState.currentPlayerIndex;
    const activeClass = isActive ? 'ff-player-panel--active' : '';

    // Same art the player sees on the board, so a count is recognisable without
    // reading it. The worker takes that player's own colour.
    const stats = [
      { key: 'score',   label: 'Score',   icon: 'vp',   value: player.score,
        title: 'Victory points' },
      { key: 'coins',   label: 'Coins',   icon: 'coin', value: player.coins,
        title: 'Coins in hand' },
      { key: 'pagoda',  label: 'Pagoda',  icon: 'pagoda', value: player.pagodaFloorsRemaining,
        title: 'Pagoda floors remaining' },
      { key: 'bridges', label: 'Bridges', icon: 'bridge', value: player.bridgeTokensRemaining,
        title: 'Bridge tokens remaining' },
      { key: 'workers', label: 'Workers', icon: `worker_${player.color}`, value: player.workersInPersonalSupply,
        ...(isRaceMode(gameState) && player.workersOnGoals > 0
          ? { note: `+${player.workersOnGoals} goals`,
              title: `Workers in personal supply: ${player.workersInPersonalSupply} - `
                + `${player.workersOnGoals} more sit on public goal cards` }
          : { title: 'Workers in personal supply' }) },
      // The note only appears if this player owns fewer fish than the ladder is
      // long. Nothing lowers `fishMax` since BAL-17 deleted the fish sacrifice, so
      // it stays empty — kept because it is public information when it is not.
      { key: 'fish',    label: 'Fish',    icon: 'fish', value: player.fish,
        note: fishOwnedByPlayer(player) < LUCKY_FISH_COSTS.length
          ? `of ${fishOwnedByPlayer(player)}` : '',
        title: `Lucky Fish tokens in supply - this player owns ${fishOwnedByPlayer(player)}` },
    ];

    const statCells = stats.map(stat => `
      <div class="ff-pstat ff-pstat--${stat.key}" title="${stat.title}${stat.note === undefined ? `: ${stat.value}` : ''}">
        <img class="ff-pstat-icon" src="images/icons/${stat.icon}.png" alt="" />
        <span class="ff-pstat-value">${stat.value}</span>
        ${stat.note ? `<span class="ff-pstat-note">${stat.note}</span>` : ''}
        <span class="ff-pstat-label">${stat.label}</span>
      </div>
    `).join('');

    // Who is driving this seat. A bot also says how hard it plays, because
    // "Player 2 took that" reads very differently against a random bot than
    // against the heuristic one.
    const seat = describeSeat(player);

    html += `
      <div class="ff-player-panel ${activeClass}"
           style="--player-accent: var(--player-${player.color});
                  --player-tint: var(--player-${player.color}-tint);">
        <h4 style="color: var(--player-${player.color});">
          <span class="ff-player-name">${player.name}</span>
          <span class="ff-player-seat ff-player-seat--${seat.kind}" title="${seat.title}">${seat.label}</span>
          ${isActive ? '<span class="ff-player-turn-tag">on turn</span>' : ''}
        </h4>
        <div class="ff-player-stats">${statCells}</div>
      </div>
    `;
  }

  html += '</div>';
  container.innerHTML = html;
}

/**
 * Repaint a bridge in its owner's colour.
 *
 * Hue-rotating the art directly was the old approach and it could never work:
 * the bridge is painted in low-saturation browns and tans, and rotating the hue
 * of a near-grey leaves a near-grey. Six owners came out as six muddy browns.
 *
 * So the art is first flattened to grayscale, then re-tinted from scratch:
 * `sepia` lays down a known monochrome base (hue ~36°), `saturate` makes it
 * vivid, and `hue-rotate` carries it from 36° to the owner's own hue. The arch's
 * light and shade survive because all of that rides on the original luminance.
 *
 * Hue alone would not separate red / orange / yellow at this size, so each
 * owner also gets its own brightness — deep red, mid orange, bright gold. Blue
 * is deliberately the darkest of the six: it is the one colour the blue water
 * would otherwise swallow. The white rim then lifts every bridge off the water,
 * and the drop shadow keeps it sitting on the board rather than floating.
 */
function getPlayerColorTintFilter(playerColor) {
  //                  hue°  saturate  brightness  contrast
  const tints = {
    red:    [4,    9,  0.90, 1.20],
    orange: [28,  10,  1.05, 1.20],
    yellow: [52,  10,  1.30, 1.20],
    green:  [146,  9,  0.95, 1.20],
    blue:   [225, 10,  0.55, 1.45],
    purple: [276,  9,  0.72, 1.30],
  };

  const rim = 'drop-shadow(0 0 1.5px rgba(255, 255, 255, 0.9)) '
    + 'drop-shadow(0 2px 3px rgba(0, 0, 0, 0.75))';

  const tint = tints[playerColor];
  if (!tint) return `saturate(1.1) brightness(0.9) ${rim}`;

  const [hue, saturate, brightness, contrast] = tint;
  return `grayscale(1) sepia(1) saturate(${saturate}) hue-rotate(${hue - 36}deg) `
    + `brightness(${brightness}) contrast(${contrast}) ${rim}`;
}

function renderRightPanel(gameState, container, onPlayerAction) {
  let html = '<h3 class="ff-column-title">Goals &amp; game state</h3><div class="ff-column-body">';

  html += renderEndGameTrigger(gameState);
  html += renderGoalZone(gameState);

  html += '</div>';
  container.innerHTML = html;

  attachPanelButtons(container, onPlayerAction);
  attachGoalStackHandlers(container, onPlayerAction);
  attachRaceGoalHandlers(container, onPlayerAction);
}

/**
 * The end-game clock, at the head of the panel.
 *
 * The Sorin supply used to be half of a two-stat strip, in the same type as
 * the turn counter — the single most consequential number on the screen sized
 * like a page number. A player who cannot see the game ending cannot plan for
 * it, and that is the whole shape of the last few turns: everyone who has not
 * noticed the supply is at 1 is about to be surprised.
 *
 * So it gets a section of its own, in the same chrome as the two goal sections
 * (jade, for the third of the three colours the panel now carries) with the
 * seal's own art. The count is the headline; the pips underneath give it a
 * shape, the way the bar does on a goal card — how much of the game is spent,
 * without a second number to read.
 *
 * It counts FESTIVALS, not seals. `sorinSupply` is what the engine calls it and
 * §3.13 is where the number comes from, but one seal is spent per festival and
 * nothing else in the interface ever says the word "Sorin" (Dean, 1 August
 * 2026) — so the only place a player meets the supply should name the thing
 * they actually do.
 *
 * The other two triggers (§R5) get one muted line rather than cards of their
 * own: both are already legible elsewhere — pagoda floors in the player panel,
 * goal cards in the section directly below — but a box called END GAME TRIGGER
 * that named only one of three would be teaching the rule wrong.
 */
function renderEndGameTrigger(gameState) {
  const left = gameState.sorinSupply;
  const total = SORIN_BY_PLAYER_COUNT[gameState.players.length]
    ?? SORIN_BY_PLAYER_COUNT[2];

  // Spent pips stay in place rather than disappearing: the row has to read as
  // a track being used up, which it cannot do if it shortens as it empties.
  const pips = Array.from({ length: total }, (unused, i) => `
    <img class="ff-sorin-pip ${i < left ? '' : 'ff-sorin-pip--spent'}"
         src="images/icons/sorin.png" alt="" />
  `).join('');

  // Down to the last festival: the count goes to warning colour and the card
  // takes a red rule. The section stays jade — the box is a fixture the player
  // has learned the position of, and recolouring the whole thing at the moment
  // it matters most is the wrong time to make them re-find it.
  const urgent = left <= 1;

  // --- The Sōrin Bonus ladder (Dean, 7 August 2026) -------------------------
  //
  // It belongs in THIS box and not one of its own. The ladder and the supply are
  // the same clock read two ways — every festival spends a seal and steps the
  // ladder — so the two numbers a player needs in order to decide "call it now or
  // build one more floor?" are how much game is left and what waiting costs. Split
  // across two panels they would have to be assembled by eye every turn.
  //
  // Rungs shown are capped at the ladder's own length: past it every festival
  // pays 0, and at six players printing seven identical zeroes to match the
  // fifteen seals would say nothing the single trailing 0 does not.
  const ladder = FESTIVAL.sorinBonusLadder;
  const held = gameState.festivalsHeld || 0;
  const nextBonus = festivalSorinBonus(held);
  const rungsToShow = Math.min(ladder.length, Math.max(total, held + 1));

  // Spent rungs stay in place and greyed, exactly as the seals above them do —
  // the row is a track being walked down, and it has to read as one. The rung
  // about to be taken is the one the eye should land on, so it is the only one
  // that carries colour.
  const rungs = ladder.slice(0, rungsToShow).map((vp, i) => {
    const state = i < held ? ' ff-fest-rung--spent' : (i === held ? ' ff-fest-rung--next' : '');
    return `<span class="ff-fest-rung${state}">${vp}</span>`;
  }).join('');

  // "Nothing left to win" is a different sentence from "+3 VP", and the player
  // who has run off the end of the ladder needs to be told plainly rather than
  // left to read a 0 as a rendering fault.
  const bonusReadout = nextBonus > 0
    ? `<strong class="ff-fest-bonus-vp">+${nextBonus} VP</strong>`
    : '<strong class="ff-fest-bonus-vp ff-fest-bonus-vp--none">none left</strong>';

  const bonusBlock = `
    <div class="ff-fest-bonus">
      <div class="ff-fest-bonus-head">
        <span class="ff-fest-bonus-label">Next festival</span>
        ${bonusReadout}
      </div>
      <div class="ff-fest-rungs" title="Sōrin Bonus to whoever calls each festival: ${ladder.join(' · ')}${
        rungsToShow < ladder.length ? '' : ' (0 from then on)'
      }">${rungs}</div>
      <div class="ff-fest-bonus-note">
        Bonus goes to the person who calls the festival${held === 0
          ? ''
          : ` - ${held} festival${held === 1 ? '' : 's'} held so far`}.
      </div>
    </div>
  `;

  // --- The final round (BAL-27) --------------------------------------------
  //
  // The old badge said LAST TURN, which was the whole truth when the trigger
  // ended the game on the spot. It no longer is: the round is played out, so the
  // number a player needs is how many turns are still coming — theirs included.
  // A countdown is also the only thing that distinguishes "you have one more
  // turn to spend" from "you are watching the last two opponents play", and
  // those call for completely different decisions.
  const owed = gameState.finalTurnsRemaining ?? 0;
  const finalRoundBadge = gameState.endGameTriggered
    ? `<span class="ff-goal-badge ff-goal-badge--urgent">${
        owed <= 1 ? 'LAST TURN' : `FINAL ROUND · ${owed} TURNS`
      }</span>`
    : '';

  // Seals borrowed from the reserve. Only ever non-zero during the final round,
  // and shown because "0 Festivals Remaining" beside a festival that just happened
  // reads as a fault unless the borrowing is on screen.
  const reserve = gameState.sorinFromReserve || 0;
  const reserveNote = reserve > 0
    ? `<div class="ff-endgame-note">
         ${reserve} further festival${reserve === 1 ? '' : 's'} held on
         seal${reserve === 1 ? '' : 's'} from the reserve - the supply is the
         clock, it never refuses a festival.
       </div>`
    : '';

  return `
    <section class="ff-goal-section ff-goal-section--endgame">
      <h3 class="ff-goal-section-head">
        <img class="ff-goal-section-icon ff-goal-section-icon--sorin" src="images/icons/sorin.png" alt="" />
        <span class="ff-goal-section-title">End Game Trigger</span>
        <span class="ff-goal-section-tag">turn ${gameState.turnCount}</span>
      </h3>
      <div class="ff-goal-stack ff-endgame-card ${urgent ? 'ff-endgame-card--urgent' : ''}">
        <div class="ff-endgame-readout">
          <span class="ff-endgame-count">${left}</span>
          <span class="ff-endgame-unit">Festival${left === 1 ? '' : 's'} Remaining</span>
          ${finalRoundBadge}
        </div>
        <div class="ff-sorin-pips" title="${left} of ${total} Festivals Remaining">${pips}</div>
        ${bonusBlock}
        <div class="ff-endgame-note">
          The game end is triggered when the last festival is called.
        </div>
        ${reserveNote}
      </div>
    </section>
  `;
}

/**
 * The Goal Zone — the lower half of the physical board.
 *
 * Four public goal stacks (top card, threshold, VP, cards left and the CURRENT
 * PLAYER'S live progress toward the top card), the current human player's
 * private goal hand and the per-player Lucky Fish tracks.
 *
 * R4: public goal reward tiles are not a rule. A public goal awards ONLY the VP
 * printed on the card, so there is no reward chip on a stack and claiming one
 * never chains into a follow-up mode.
 *
 * The progress readout is the point of this panel: without it the stacks are
 * decoration, and a learning player has no way to see which goal is one bridge
 * away from being claimable.
 */
function renderGoalZone(gameState) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const claimMode = getActionModeInfo() === 'publicGoal';

  // Three separate places to score, so three separate sections: each one is
  // banded in its own colour and headed by the piece's own art, because a
  // single undifferentiated run of cards was impossible to navigate.
  let html = '';

  // --- Public goal stacks (classic) or the four race cards (race) ---
  const raceMode = isRaceMode(gameState);
  if (raceMode) html += renderRaceGoalsSection(gameState);
  else html += `
    <section class="ff-goal-section ff-goal-section--public">
      <h3 class="ff-goal-section-head">
        <img class="ff-goal-section-icon" src="images/icons/goal_public.png" alt="" />
        <span class="ff-goal-section-title">Public Goals</span>
        <span class="ff-goal-section-tag">shared</span>
      </h3>
      <div class="ff-goal-zone-note">Anyone may claim these - progress shown for ${player.name}</div>
  `;

  (raceMode ? [] : gameState.publicGoalStacks).forEach((stack, index) => {
    const summary = summarisePublicStack(gameState, stack, player.id);

    if (!summary.card) {
      html += `
        <div class="ff-goal-stack ff-goal-stack--spent" data-stack-index="${index}">
          <div class="ff-goal-stack-top">
            <span class="ff-goal-stack-name">${stack.name}</span>
            <span class="ff-goal-badge ff-goal-badge--spent">CLEARED</span>
          </div>
          <div class="ff-goal-stack-text">All 6 cards claimed.</div>
        </div>
      `;
      return;
    }

    const claimable = claimMode && summary.met;
    const classes = [
      'ff-goal-stack',
      summary.met ? 'ff-goal-stack--met' : 'ff-goal-stack--unmet',
      claimable ? 'ff-goal-stack--claimable' : '',
    ].join(' ');
    const title = summary.met
      ? (claimMode ? 'Click to claim this goal' : `Ready to claim - ${summary.text}`)
      : `Not met - ${summary.text}`;

    html += `
      <div class="${classes}" data-stack-index="${index}" title="${title}">
        <div class="ff-goal-stack-top">
          <span class="ff-goal-stack-name">${stack.name}</span>
          <span class="ff-goal-badge ${summary.met ? 'ff-goal-badge--met' : 'ff-goal-badge--unmet'}">
            ${summary.met ? 'READY' : 'NOT YET'}
          </span>
        </div>
        <div class="ff-goal-stack-text">${stack.text}</div>
        <div class="ff-goal-readout">${goalReadoutHtml(summary.progress, summary.card.condition)}</div>
        <div class="ff-goal-meter">
          <div class="ff-goal-progress-bar">
            <span class="${summary.met ? 'ff-goal-progress-fill--met' : ''}"
                  style="width: ${progressPercent(summary.progress)}%;"></span>
          </div>
          <span class="ff-goal-remaining"
                title="${stack.cards.length} card${stack.cards.length === 1 ? '' : 's'} left in this stack"
          >${stack.cards.length} card${stack.cards.length === 1 ? '' : 's'}</span>
          <span class="ff-goal-vp">${summary.card.vp} VP</span>
        </div>
      </div>
    `;
  });

  if (!raceMode) html += '</section>';

  // --- Private goal hand (secret: only ever the human player on turn) ---
  html += `
    <section class="ff-goal-section ff-goal-section--private">
      <h3 class="ff-goal-section-head">
        <img class="ff-goal-section-icon" src="images/icons/goal_private.png" alt="" />
        <span class="ff-goal-section-title">Private Goals</span>
        <span class="ff-goal-section-tag">yours</span>
      </h3>
  `;
  if (!player.isHuman) {
    html += `<div class="ff-goal-zone-note">Hidden while ${player.name} (AI) is on turn.</div>`;
  } else if (!player.privateGoals || player.privateGoals.length === 0) {
    html += '<div class="ff-goal-zone-note">No private goals left in hand.</div>';
  } else {
    for (const goal of player.privateGoals) {
      const progress = describeProgress(gameState, player.id, goal.condition);
      html += `
        <div class="ff-private-goal ${progress.met ? 'ff-private-goal--met' : ''}">
          <div class="ff-goal-stack-top">
            <span class="ff-goal-stack-name">${goal.title}</span>
            <span class="ff-goal-vp">${goal.vp} VP</span>
          </div>
          <div class="ff-goal-stack-text">${goal.text}</div>
          <div class="ff-goal-stack-target">
            <span class="ff-goal-remaining">${describeGoalProgress(progress, goal.condition)}</span>
            <span class="ff-goal-badge ff-goal-badge--${progress.met ? 'met' : 'unmet'}">${progress.met ? 'READY' : 'NOT YET'}</span>
          </div>
        </div>
      `;
    }
  }

  html += '</section>';

  // BAL-13 deleted §7.3 and the board space that went with it. The Lucky Fish
  // track is not a goal either — it is the price list for a side action, so it
  // lives beside the Lucky Fish button in the action column instead.

  return html;
}

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th". Only ever used on small counts. */
function ordinal(n) {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
  return `${n}${suffix}`;
}

/**
 * The festival scoring breakdown (§6).
 *
 * A festival is the biggest single scoring event in the game and it pays FOUR
 * different ways at once — every player's pieces, the caller's firefly bonus,
 * the Sorin seal and the fish return. Watching three numbers jump with no
 * explanation is the fastest way to lose a player's trust in the scoring, so
 * this lays out the arithmetic exactly as the engine performed it.
 *
 * `result` is what holdFestival() returned; nothing here recomputes a rule.
 */
export function showFestivalScoreModal(result, onDismiss) {
  const host = document.getElementById('festivalModal');
  if (!host || !result) {
    if (onDismiss) onDismiss();
    return;
  }

  const { firefly } = result;
  const vp = result.vpPerPiece;

  // Older breakdowns (a bug report captured before 7 August 2026, a replay) have
  // no Sōrin Bonus at all. Default it rather than let the modal throw - a scoring
  // explanation that fails to open is worse than one missing a line.
  const bonus = result.sorinBonus
    || { vp: 0, festivalNumber: null, next: 0, ladder: [] };

  // Each piece type gets its own column: the count, the sum that produced its
  // points, and the points. Three separate columns rather than one "pieces"
  // sentence, so the reason a player scored what they did is readable at a
  // glance instead of parsed out of prose.
  const pieceCell = (count) => count
    ? `<span class="ff-fest-calc">${count} × ${vp}</span><strong>${count * vp}</strong>`
    : '<span class="ff-fest-none">-</span>';

  const rows = result.players
    .slice()
    .sort((a, b) => b.totalVP - a.totalVP)
    .map(row => {
      const isCaller = row.id === result.callerId;

      return `
        <tr class="${row.totalVP > 0 ? '' : 'ff-fest-row--blank'}">
          <td class="ff-fest-player">
            <span class="ff-fest-dot" style="background: var(--player-${row.color});"></span>
            ${row.name}${isCaller ? '<span class="ff-fest-caller">called it</span>' : ''}
          </td>
          <td class="ff-fest-num">${pieceCell(row.floors)}</td>
          <td class="ff-fest-num">${pieceCell(row.bridges)}</td>
          <td class="ff-fest-num">${pieceCell(row.workers)}</td>
          <td class="ff-fest-num">${isCaller && row.fireflyVP
            ? `<strong>${row.fireflyVP}</strong>`
            : '<span class="ff-fest-none">-</span>'}</td>
          <td class="ff-fest-num">${isCaller && row.sorinBonus
            ? `<strong>${row.sorinBonus}</strong>`
            : '<span class="ff-fest-none">-</span>'}</td>
          <td class="ff-fest-num ff-fest-total"><strong>${row.totalVP > 0 ? '+' : ''}${row.totalVP}</strong></td>
        </tr>
      `;
    }).join('');

  const fishBack = result.players.filter(r => r.fishReturned).map(r => r.name);

  host.style.display = 'flex';
  host.innerHTML = `
    <div class="ff-festival-card">
      <div class="ff-festival-head">
        <img class="ff-festival-icon" src="images/action_festival.png" alt="" />
        <div>
          <h2 class="ff-festival-title">Festival on ${getIslandName(result.islandId)}</h2>
          <div class="ff-festival-sub">
            ${result.callerName} called it ·
            ${result.size} island, ${result.vpPerPiece} VP per piece ·
            pagoda ${result.pagodaHeight} floor${result.pagodaHeight === 1 ? '' : 's'} ·
            bridged to ${result.bridgeCount} island${result.bridgeCount === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      <table class="ff-festival-table">
        <thead>
          <tr>
            <th>Player</th>
            <th class="ff-fest-col">
              <img src="images/icons/pagoda.png" alt="" /><span>Pagoda</span>
            </th>
            <th class="ff-fest-col">
              <img src="images/icons/bridge.png" alt="" /><span>Bridges</span>
            </th>
            <th class="ff-fest-col">
              <img src="images/icons/worker_neutral.png" alt="" /><span>Workers</span>
            </th>
            <th class="ff-fest-col">
              <img src="images/icons/vp.png" alt="" /><span>Firefly</span>
            </th>
            <th class="ff-fest-col">
              <img src="images/icons/sorin.png" alt="" /><span>Sōrin</span>
            </th>
            <th class="ff-fest-col"><span>VP gained</span></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>

      <div class="ff-festival-notes">
        <div>
          <strong>Firefly bonus</strong> (caller only):
          ${firefly.onIsland} worker${firefly.onIsland === 1 ? '' : 's'} on ${getIslandName(result.islandId)}
          + ${firefly.onNeighbours} on the ${firefly.neighbourIslands.length}
          island${firefly.neighbourIslands.length === 1 ? '' : 's'} one bridge away
          = ${firefly.onIsland + firefly.onNeighbours} × ${firefly.perWorker}
          = <strong>${firefly.vp} VP</strong>
        </div>
        ${bonus.festivalNumber ? `
        <div>
          <strong>Sōrin bonus</strong> (caller only):
          the ${ordinal(bonus.festivalNumber)} festival of the game
          ${bonus.vp > 0
            ? `pays <strong>${bonus.vp} VP</strong>`
            : 'is past the end of the ladder, so it pays <strong>no bonus</strong>'}
          · the next one is worth ${bonus.next > 0 ? `<strong>${bonus.next} VP</strong>` : '<strong>nothing</strong>'}
        </div>` : ''}
        <div>
          <strong>Sorin</strong>: ${getIslandName(result.islandId)} is sealed and can never host another festival
          or take another pagoda floor · ${result.sorinRemaining} left in the supply
        </div>
        <div>
          <strong>Fish</strong>: ${fishBack.length
            ? `${fishBack.join(', ')} had a worker here, so ${fishBack.length === 1 ? 'their' : 'their'} fish all return to supply`
            : 'nobody had a worker here, so no fish return'}
        </div>
      </div>

      <div class="ff-festival-actions">
        <button id="festivalOk" class="ff-festival-ok">OK</button>
      </div>
    </div>
  `;

  const close = () => {
    host.style.display = 'none';
    host.innerHTML = '';
    document.removeEventListener('keydown', onKey);
    if (onDismiss) onDismiss();
  };
  const onKey = (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') close();
  };

  host.querySelector('#festivalOk').addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  host.querySelector('#festivalOk').focus();
}

/** In Public Goal mode, the met stacks in the Goal Zone are click targets. */
function attachGoalStackHandlers(container, onPlayerAction) {
  if (!onPlayerAction) return;
  container.querySelectorAll('.ff-goal-stack--claimable').forEach(el => {
    el.addEventListener('click', (e) => {
      onPlayerAction({
        type: 'claimPublicGoal',
        stackIndex: parseInt(e.currentTarget.dataset.stackIndex, 10),
      });
    });
  });
}

/**
 * The end screen (B9, §8 "Final scoring").
 *
 * Two things were wrong before: the ranking ignored the coin tie-break and
 * simply called `scores[0]` the winner, and the screen showed a bare VP total
 * with none of the end-game arithmetic that produced it.
 *
 * Ranking is now: most VP wins; tied on VP, most coins wins; still tied, it is
 * a SHARED victory (§8 step 5) and every player on the top line is named.
 *
 * The per-player breakdown reads `player.endGame`, which
 * `applyEndGameBonuses()` fills in:
 *   { chainLength, chainBonus }
 * It is rendered defensively — if the engine has not populated it (an
 * abandoned game, an old save) the line simply omits the detail rather than
 * printing `undefined`. BAL-13 removed an end-game VP penalty with the §7.3 side
 * action that charged it, and BAL-30 removed `longestChainBonus`, the +15 for
 * the largest group of all — so end-game island scoring is now a single line.
 */
export function renderEndScreen(container, gameState, onRestart) {
  // Ranking and "who won" both come from the ENGINE now. This screen used to
  // re-implement the score-then-coins sort by hand, which is one copy of a rule
  // too many: the simulation harnesses had drifted from it in both directions
  // (see getWinners() in game.js). Copies are taken so nothing a renderer does
  // can reach a live player object.
  const scores = getFinalRankings(gameState).map(p => ({ ...p }));
  const winners = getWinners(gameState).map(p => ({ ...p }));
  const top = scores[0];
  const shared = winners.length > 1;

  // WHO was driving each seat, on the headline and on every score line.
  //
  // The whole point of the end screen is "who won", and with three bots on the
  // table that question is really "did the good bot win" — a hard-bot win and an
  // easy-bot win say completely opposite things about a balance change. The badge
  // is the same one the player panels carry all game (describeSeat()), so the
  // wording matches the setup screen's buttons.
  const seatBadge = (player) => {
    const seat = describeSeat(player);
    return `<span class="ff-score-seat ff-score-seat--${seat.kind}"`
      + ` title="${seat.title}">${seat.label}</span>`;
  };

  const winnerLine = shared
    ? `🎉 <strong>Shared victory</strong> - `
      + `${winners.map(w => `${w.name} ${seatBadge(w)}`).join(' &amp; ')} `
      + `tie on <strong>${top.score}</strong> VP and <strong>${top.coins || 0}</strong> coins! 🎉`
    : `🎉 <strong>${top.name}</strong> ${seatBadge(top)} wins with `
      + `<strong>${top.score}</strong> VP! 🎉`;

  const raceMode = isRaceMode(gameState);
  const raceCards = raceMode ? (gameState.raceGoals || []) : [];

  // Who got which space of each race card, first claimant first
  const raceSummary = raceMode ? `
        <div class="ff-end-race">
          <h2>Public goals</h2>
          ${raceCards.map(card => `
          <div class="ff-end-race-card">
            <span class="ff-end-race-name">${card.name}</span>
            <span class="ff-end-race-text">${card.text}</span>
            <span class="ff-end-race-claims">${card.claims.length
              ? card.claims.map(claim => {
                  const owner = gameState.players.find(pl => String(pl.id) === String(claim.playerId));
                  return `<span class="ff-end-race-claim"><img src="images/icons/worker_${owner ? owner.color : 'neutral'}.png" alt="" />`
                    + `${owner ? owner.name : '?'} <strong>${claim.vp} VP</strong></span>`;
                }).join('')
              : '<em>unclaimed</em>'}</span>
          </div>`).join('')}
        </div>` : '';

  const scoreLines = scores.map((p, idx) => {
    const eg = p.endGame || {};
    const detail = [];

    // BAL-15: the number is now the size of the biggest group of islands joined
    // by your bridges, so the wording says "group", not "chain".
    if (typeof eg.chainLength === 'number') {
      detail.push(`Largest island group: <strong>${eg.chainLength}</strong> island${eg.chainLength === 1 ? '' : 's'}`
        + ` (+${eg.chainBonus || 0} VP)`);
    }
    // Race mode: what the race goals paid this player (VP source 'raceGoal').
    if (raceMode) {
      const claimed = raceCards.flatMap(card => card.claims)
        .filter(claim => String(claim.playerId) === String(p.id));
      detail.push(`Public goals: <strong>${claimed.reduce((sum, c) => sum + c.vp, 0)}</strong> VP`
        + ` (${claimed.length} claimed)`);
    }
    detail.push(`${p.coins || 0} coins`);

    // Rank number: players sharing the top line share rank 1
    const rank = shared && winners.some(w => w.id === p.id) ? '=1' : `${idx + 1}`;

    return `
      <div class="ff-score-line">
        <span class="ff-score-name">${rank}. ${p.name} ${seatBadge(p)}</span>
        <span class="ff-score-detail">${detail.join(' &nbsp;·&nbsp; ')}</span>
        <span class="ff-score-vp">${p.score} VP</span>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="ff-end-screen">
      <div class="ff-end-content">
        <h1>Game Over!</h1>
        <div class="ff-winner">${winnerLine}</div>

        <div class="ff-scores">${scoreLines}</div>
        ${raceSummary}

        <div class="ff-goal-zone-note">
          Tie-break: most points, then most coins, then a shared victory.
        </div>

        <button onclick="document.getElementById('restartBtn').click()">Play Again</button>
      </div>
    </div>

    <button id="restartBtn" style="display: none;" onclick=""></button>
  `;

  container.querySelector('#restartBtn').onclick = onRestart;
}
