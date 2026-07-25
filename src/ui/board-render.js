/**
 * Board rendering and UI display
 * Handles SVG board visualization, player panels, goal cards
 */

import { getIsland, getWaterBonus } from '../engine/boards.js';
import { getWaterRewardTile, getTileSizeForBoard } from '../engine/water-bonuses.js';
import { describeProgress } from '../engine/goal-conditions.js';
import { CROW, LUCKY_FISH_COSTS, ISLAND_SIZES } from '../engine/rules.js';

export function renderGameScreen(container, gameState, onPlayerAction, onUndo) {
  const html = `
    <div class="ff-game">
      <!-- Left column: player details -->
      <div class="ff-column ff-column--players ff-left-panel" id="leftPanel"></div>

      <!-- Action column: the one place the player acts from -->
      <div class="ff-column ff-column--actions ff-action-column">
        <h3 class="ff-column-title">Choose an action</h3>

        <div class="ff-turn-banner" id="turnInfo"></div>

        <!-- Action Menu -->
        <div class="ff-action-menu" id="actionMenu"></div>

        <!-- Action Mode Info -->
        <div id="actionModeInfo" class="ff-action-mode-info" style="display: none;"></div>

        <!-- Controls for multi-step action modes (Move 3, Recruit) -->
        <div id="actionPanel"></div>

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

export function getActionModeInfo() {
  const modeInfo = document.getElementById('actionModeInfo');
  return modeInfo ? modeInfo.dataset.actionMode : null;
}

export function setActionModeInfo(actionMode, message) {
  const modeInfo = document.getElementById('actionModeInfo');
  if (!modeInfo) return;

  if (actionMode) {
    modeInfo.dataset.actionMode = actionMode;
    modeInfo.textContent = message || `Select target for ${actionMode}...`;
    modeInfo.style.display = 'block';
  } else {
    modeInfo.dataset.actionMode = '';
    modeInfo.style.display = 'none';
  }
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
 * Distinct bridges touching an island, counting every owner (§5.4 req. 2).
 * Bridges, not segments — a 4-segment bridge counts once.
 */
export function countBridgesOnIsland(gameState, islandId) {
  let count = 0;
  for (const bridge of gameState.bridges) {
    const conn = gameState.board.connections.find(c => c.id === bridge.connectionId);
    if (!conn) continue;
    if (conn.from === islandId || conn.to === islandId) count += 1;
  }
  return count;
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
  if (!island) return `${islandId} is not an island on this board.`;

  if (island.isStarter) {
    return `${islandId} is a start island — it has no pagoda spot, so it can never host a festival.`;
  }
  if (island.pagoda && island.pagoda.sorinCapped) {
    return `${islandId} has already hosted a festival — its pagoda is sealed with a Sōrin.`;
  }

  const size = island.tile ? island.tile.size : null;
  const sizeLabel = size ? size.charAt(0).toUpperCase() + size.slice(1) : 'This';
  const height = island.pagoda ? island.pagoda.floors.length : 0;

  // Req. 1 — minimum pagoda height, printed on the tile (R9)
  const minHeight = size && ISLAND_SIZES[size] ? ISLAND_SIZES[size].minFestivalHeight : 1;
  if (height < minHeight) {
    return `The pagoda on ${islandId} is ${height} floor${height === 1 ? '' : 's'}, `
      + `and this ${sizeLabel} island needs ${minHeight}.`;
  }

  // Req. 2 — distinct bridges touching the island must be >= the pagoda's height
  const bridgeCount = countBridgesOnIsland(gameState, islandId);
  if (bridgeCount < height) {
    return `The pagoda on ${islandId} is ${height} floor${height === 1 ? '' : 's'} but only `
      + `${bridgeCount} bridge${bridgeCount === 1 ? '' : 's'} `
      + `${bridgeCount === 1 ? 'reaches' : 'reach'} this island — you need at least ${height}.`;
  }

  // Req. 3 — one of your own workers must be standing there
  if ((island.workers[playerId] || 0) === 0) {
    return `You have no worker on ${islandId}, and the caller must be present.`;
  }

  // Req. 4 — majority of PIECES (workers + pagoda floors + bridges), ties allowed
  const pieces = countFestivalPieces(gameState, islandId);
  const mine = pieces[playerId] || 0;
  let best = 0;
  let bestName = null;
  for (const pid in pieces) {
    if (pieces[pid] > best) {
      best = pieces[pid];
      bestName = gameState.players[pid] ? gameState.players[pid].name : `Player ${pid}`;
    }
  }
  if (mine < best) {
    return `You have ${mine} pieces on ${islandId} and ${bestName} has ${best} — `
      + 'you need the majority (a tie is enough).';
  }

  return null;
}

/**
 * Pieces per player on an island for the majority test: workers + pagoda floors
 * + distinct bridges touching it. Returns { playerId: count }.
 */
function countFestivalPieces(gameState, islandId) {
  const island = gameState.islands[islandId];
  const counts = {};
  const add = (pid, n) => { counts[pid] = (counts[pid] || 0) + n; };

  for (const pid in island.workers) add(pid, island.workers[pid] || 0);
  for (const floor of (island.pagoda ? island.pagoda.floors : [])) add(floor.playerId, 1);
  for (const bridge of gameState.bridges) {
    const conn = gameState.board.connections.find(c => c.id === bridge.connectionId);
    if (!conn) continue;
    if (conn.from === islandId || conn.to === islandId) add(bridge.ownerId, 1);
  }

  return counts;
}

/**
 * Work out why (if at all) an action is unavailable to the current player.
 * Turn-phase enforcement plus cheap resource checks only — per-action
 * preconditions (is there a legal festival island, etc.) come in a later phase.
 * Returns a reason string when unavailable, or null when the action is allowed.
 */
function getActionUnavailableReason(gameState, actionId) {
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  const turnState = gameState.turnState || {};
  const mainActionDone = !!turnState.mainActionDone;
  const sideActionDone = !!turnState.sideActionDone;

  const MAIN_ACTIONS = ['bridge', 'pagoda', 'move3', 'festival'];
  const SIDE_ACTIONS = ['privateGoal', 'publicGoal', 'crow', 'fish'];

  if (!currentPlayer.isHuman) {
    return `Waiting for ${currentPlayer.name} (AI) to finish their turn`;
  }

  // An extra main action granted by a Lucky Fish is allowed even once the
  // turn's own main action has been spent.
  const entitlement = pendingEntitlementFor(turnState, actionId);

  if (MAIN_ACTIONS.includes(actionId) && mainActionDone && !entitlement) {
    return 'Main action already taken this turn';
  }

  if (SIDE_ACTIONS.includes(actionId) && sideActionDone) {
    return 'Side action already taken this turn';
  }

  switch (actionId) {
    case 'bridge':
      if (!(currentPlayer.bridgeTokensRemaining > 0)) {
        return 'No bridge tokens remaining';
      }
      break;

    case 'pagoda':
      if (!(currentPlayer.pagodaFloorsRemaining > 0)) {
        return 'No pagoda floors remaining';
      }
      break;

    case 'festival': {
      // B1/B2 — the festival requirements are per-island, so the button is only
      // dead when NO island qualifies. When exactly one island is close, name
      // its blocker; otherwise summarise, and let the island click give detail.
      const candidates = gameState.board.islands
        .map(def => def.id)
        .filter(id => !gameState.islands[id].isStarter
          && !(gameState.islands[id].pagoda && gameState.islands[id].pagoda.sorinCapped));
      const reasons = candidates
        .map(id => getFestivalBlockReason(gameState, id, currentPlayer.id))
        .filter(reason => reason !== null);
      if (reasons.length === candidates.length) {
        return candidates.length === 0
          ? 'No island can host a festival — every pagoda is sealed'
          : (reasons.length === 1 ? reasons[0] : 'No island meets all four festival requirements yet');
      }
      break;
    }

    case 'privateGoal':
      if (!currentPlayer.privateGoals || currentPlayer.privateGoals.length === 0) {
        return 'No private goal cards in hand';
      }
      break;

    case 'publicGoal':
      if (gameState.publicGoalStacks.every(stack => stack.cards.length === 0)) {
        return 'Every public goal card has been claimed';
      }
      break;

    // R2 — you need 4+ VP to take the Crow, and the 4 VP is charged on EVERY
    // take. Below the entry requirement the action is simply not available.
    case 'crow':
      if (currentPlayer.score < CROW.entryRequirement) {
        return `You need ${CROW.entryRequirement} VP to take the Crow `
          + `(you have ${currentPlayer.score}) — the ${CROW.takeCost} VP is charged every time`;
      }
      break;

    case 'fish': {
      if (!(currentPlayer.fish > 0)) {
        return 'No lucky fish tokens';
      }
      // R1 — your own 3/5/7 track, priced from YOUR fishPlaced count
      const next = nextLuckyFishForPlayer(currentPlayer);
      if (!next) {
        return 'All 3 of your fish are already in the Palace';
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
      actions: [
        { id: 'bridge', label: 'Bridge', image: 'images/action_bridge.png' },
        { id: 'pagoda', label: 'Pagoda', image: 'images/action_build_pagoda.png' },
        { id: 'move3', label: 'Move 3', image: 'images/action_move_3.png' },
        { id: 'festival', label: 'Festival', image: 'images/action_festival.png' },
      ],
    },
    {
      key: 'side',
      title: 'Side action',
      note: 'one per turn',
      doneFlag: 'sideActionDone',
      actions: [
        { id: 'privateGoal', label: 'Private Goal', image: 'images/action_complete_goal_private.png' },
        { id: 'publicGoal', label: 'Public Goal', image: 'images/action_complete_goal_public.png' },
        { id: 'crow', label: 'Crow', image: 'images/action_raven.png' },
        { id: 'fish', label: 'Lucky Fish', image: 'images/action_lucky_fish.png' },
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
        ? (entitlement ? `${action.label} — ${entitlement} available (free)` : action.label)
        : `${action.label} — ${unavailableReason}`;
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
  const endTurnHint = endTurnDisabled
    ? `${currentPlayer.name} (AI) is thinking...`
    : (turnState.mainActionDone
      ? 'Main action taken — safe to end your turn'
      : 'Main action not yet taken');
  const endTurnTitle = endTurnDisabled
    ? `Waiting for ${currentPlayer.name} (AI) to finish their turn`
    : 'Finish your turn and pass to the next player';

  container.innerHTML = `
    <span class="ff-turn-controls-hint">${endTurnHint}</span>
    <div class="ff-turn-controls-buttons">
      <button
        class="ff-undo-button"
        onclick="document.getElementById('undoBtn').click()"
        title="Undo the last action"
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
function renderActionPanel(gameState, container, onPlayerAction) {
  const mode = getActionModeInfo();

  if (mode === 'move3') {
    renderMove3Panel(gameState, container, onPlayerAction);
    return;
  }

  if (mode === 'recruit') {
    renderRecruitPanel(gameState, container, onPlayerAction);
    return;
  }

  if (mode === 'publicGoal') {
    renderPublicGoalPanel(gameState, container, onPlayerAction);
    return;
  }

  if (mode === 'privateGoal') {
    renderPrivateGoalPanel(gameState, container, onPlayerAction);
    return;
  }

  if (mode === 'crow') {
    renderCrowPanel(gameState, container, onPlayerAction);
    return;
  }

  if (mode === 'fish') {
    renderFishPanel(gameState, container, onPlayerAction);
    return;
  }

  container.innerHTML = '';
  container.style.display = 'none';
}

// ---------------------------------------------------------------------------
// Goal / Crow / Lucky Fish shared display helpers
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
// Side-action panels: Public Goal, Private Goal, Crow, Lucky Fish
// ---------------------------------------------------------------------------

function renderPublicGoalPanel(gameState, container, onPlayerAction) {
  const player = gameState.players[gameState.currentPlayerIndex];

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
          title="${summary.met ? 'Claim this goal' : `Not met yet — ${summary.text}`}"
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
        <span class="ff-move-coins">Side action — your main action is untouched</span>
      </div>
      <ul class="ff-claim-list">${rows}</ul>
      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button" data-panel-action="cancelMode">Cancel</button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

function renderPrivateGoalPanel(gameState, container, onPlayerAction) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const goals = player.privateGoals || [];

  const rows = goals.map((goal, index) => {
    // All 50 cards from §11 carry a real, machine-checkable condition, so the
    // met state is genuine — the row used to be hard-coded `--met`, which showed
    // every unmet goal styled as claimable and offered live claim buttons the
    // engine then refused.
    const progress = describeProgress(gameState, player.id, goal.condition);
    const met = progress.met;
    const disabled = met ? '' : 'disabled';
    const why = met ? '' : ' title="You do not meet this goal yet"';

    return `
      <li class="ff-claim-row ${met ? 'ff-claim-row--met' : ''}">
        <span class="ff-claim-name">${goal.title} <em>${goal.vp} VP</em></span>
        <span class="ff-claim-text">${goal.text}</span>
        <span class="ff-claim-detail">
          ${describeGoalProgress(progress, goal.condition)}
          <span class="ff-goal-badge ff-goal-badge--${met ? 'met' : 'unmet'}">${met ? 'READY' : 'NOT YET'}</span>
        </span>
        <span class="ff-claim-buttons">
          <button class="ff-panel-button ff-panel-button--primary" ${disabled}${why}
                  data-panel-action="claimPrivateGoal"
                  data-goal-index="${index}"
                  data-reward="coins">${goal.vp} VP + 2 coins</button>
          <button class="ff-panel-button ff-panel-button--primary" ${disabled}${why}
                  data-panel-action="claimPrivateGoal"
                  data-goal-index="${index}"
                  data-reward="worker">${goal.vp} VP + recruit 1</button>
        </span>
      </li>
    `;
  }).join('');

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Complete a Private Goal</span>
        <span class="ff-move-coins">Side action · secret to you · pick the reward you want</span>
      </div>
      <div class="ff-action-panel-note">
        Reveal a goal you have met to score it, and take either 2 coins or 1 recruit
        (§7.2). One goal per turn, public or private.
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
 * Take the Crow (§7.3, R2).
 *
 * The whole economy of this action changed: the 4 VP is charged on EVERY take,
 * not once per player ever, and there is no buyback — the Crow only leaves you
 * when somebody else takes it off you. So the panel has three jobs: refuse the
 * action below 4 VP, show the exact score the take will leave you on, and be
 * honest that the −10 VP at game end is only escapable if a rival takes it.
 */
function renderCrowPanel(gameState, container, onPlayerAction) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const holderIndex = gameState.crowHolder;
  const holder = holderIndex !== null && holderIndex !== undefined
    ? gameState.players[holderIndex]
    : null;

  // R2 — 4+ VP to take it, and 4 VP charged every single time
  const canAfford = player.score >= CROW.entryRequirement;
  const blockReason = canAfford
    ? null
    : `You need ${CROW.entryRequirement} VP to take the Crow and you have ${player.score}.`;

  const costLine = canAfford
    ? `<strong class="ff-crow-cost">−${CROW.takeCost} VP, charged every time you take it.</strong>
       Score ${player.score} &rarr; ${player.score - CROW.takeCost}.`
    : `<strong class="ff-crow-cost">${blockReason}</strong>`;

  const holderLine = holder
    ? (holder.id === player.id
      ? `You already hold the Crow — taking it again costs you another ${CROW.takeCost} VP `
        + 'for another bonus.'
      : `${holder.name} holds the Crow. Taking it costs them nothing.`)
    : 'The Crow is on its board space.';

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Take the Crow (Karasu)</span>
        <span class="ff-move-coins">Side action</span>
      </div>
      <div class="ff-action-panel-note">
        ${costLine}<br/>
        ${holderLine}<br/>
        While you hold it you gain
        <strong class="ff-crow-free">+${CROW.incomePerTurn} coins at the start of each of your turns</strong>
        (from the turn after you take it).<br/>
        Holding the Crow at game end costs
        <strong class="ff-crow-cost">−${CROW.endGamePenalty} VP</strong>.
        There is no buyback — the only way to be rid of it is for another player to take it.
      </div>
      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button ${canAfford ? 'ff-panel-button--primary' : ''}"
                data-panel-action="crowTake" data-bonus="recruit2"
                title="${blockReason || `Pay ${CROW.takeCost} VP, then recruit 2 workers onto a start island`}"
                ${canAfford ? '' : 'disabled'}>Take + Recruit 2</button>
        <button class="ff-panel-button ${canAfford ? 'ff-panel-button--primary' : ''}"
                data-panel-action="crowTake" data-bonus="coins3"
                title="${blockReason || `Pay ${CROW.takeCost} VP, then gain 3 coins`}"
                ${canAfford ? '' : 'disabled'}>Take + Gain 3 Coins</button>
        <button class="ff-panel-button" data-panel-action="cancelMode">Cancel</button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

/**
 * Use a Lucky Fish (§7.4, R1, B8).
 *
 * R1: the price is read off THIS player's own track — their 1st fish costs 3,
 * their 2nd 5, their 3rd 7 — not off a shared 3-slot strip. Slots never block:
 * every player climbs their own ladder independently.
 * B8: the extra action may be any of the FOUR main actions. Move 3 used to be
 * excluded here; it is not excluded by the rules.
 */
function renderFishPanel(gameState, container, onPlayerAction) {
  const player = gameState.players[gameState.currentPlayerIndex];
  const next = nextLuckyFishForPlayer(player);

  const extraActions = [
    { id: 'bridge',   label: 'Build a Bridge' },
    { id: 'pagoda',   label: 'Build a Pagoda' },
    { id: 'move3',    label: 'Move 3' },
    { id: 'festival', label: 'Hold a Festival' },
  ];

  const affordable = !!next && player.coins >= next.cost && player.fish >= 1;

  const buttons = extraActions.map(extra => {
    let reason = null;
    if (!next) reason = 'All 3 of your fish are already in the Palace';
    else if (player.fish < 1) reason = 'No fish tokens left';
    else if (player.coins < next.cost) reason = `Your next fish costs ${next.cost} coins`;
    else if (extra.id === 'bridge' && player.bridgeTokensRemaining <= 0) reason = 'No bridge tokens remaining';
    else if (extra.id === 'pagoda' && player.pagodaFloorsRemaining <= 0) reason = 'No pagoda floors remaining';
    else if (extra.id === 'festival') reason = getActionUnavailableReason(gameState, 'festival');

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
          ? `Your fish ${next.index + 1} of 3 · ${next.cost} coins`
          : 'All 3 fish placed'}</span>
        <span class="ff-move-coins">You have ${player.coins} coins and ${player.fish} fish</span>
      </div>

      ${renderFishTrackHtml(gameState)}

      <div class="ff-action-panel-note">
        Place one of your fish in the Palace and pay <strong>your own</strong> next price
        (3, then 5, then 7 coins — every player climbs their own ladder), then immediately
        take an extra <strong>Bridge, Pagoda, Move 3 or Festival</strong> action.
        The extra action does not use up your main action, and your fish all come back
        when a festival is held on an island where you have a worker.
        ${affordable ? '' : '<em>You cannot afford your next fish right now.</em>'}
      </div>

      <div class="ff-action-panel-buttons">
        ${buttons}
        <button class="ff-panel-button" data-panel-action="cancelMode">Cancel</button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

/**
 * The Lucky Fish tracks — one row per player (R1).
 *
 * There is no shared 3-slot strip any more. Each player has their own 3/5/7
 * ladder and their own `fishPlaced` position on it, so the panel has to show
 * every player's ladder to be readable: you need to see that a rival's next
 * fish costs 7 while yours still costs 3.
 */
function renderFishTrackHtml(gameState) {
  const currentId = gameState.currentPlayerIndex;

  return gameState.players.map(player => {
    const placed = player.fishPlaced || 0;
    const next = nextLuckyFishForPlayer(player);

    const slots = LUCKY_FISH_COSTS.map((cost, index) => {
      const spent = index < placed;
      const isNext = next && next.index === index;
      return `
        <div class="ff-fish-slot ${spent ? 'ff-fish-slot--taken' : 'ff-fish-slot--free'} ${isNext ? 'ff-fish-slot--next' : ''}"
             data-slot-index="${index}">
          <div class="ff-fish-slot-cost">${cost}<span>c</span></div>
          <div class="ff-fish-slot-owner" ${spent ? `style="color: var(--player-${player.color});"` : ''}>
            ${spent ? 'placed' : (isNext ? 'next' : 'free')}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="ff-fish-player-track ${player.id === currentId ? 'ff-fish-player-track--active' : ''}">
        <div class="ff-fish-player-name" style="color: var(--player-${player.color});">
          ${player.name}
          <span class="ff-fish-player-state">
            ${placed}/3 in Palace · ${player.fish} in supply
          </span>
        </div>
        <div class="ff-fish-track">${slots}</div>
      </div>
    `;
  }).join('');
}

/**
 * The Lucky Fish price list, compact enough to sit under the Lucky Fish button
 * in the action column: one row per player, three pips each (3 / 5 / 7 coins),
 * filled in that player's colour once spent. It is what you weigh when deciding
 * whether to press the button, so it belongs next to the button — not filed
 * among the goals.
 */
function renderFishStripHtml(gameState) {
  const currentId = gameState.currentPlayerIndex;

  const rows = gameState.players.map(player => {
    const placed = player.fishPlaced || 0;
    const next = nextLuckyFishForPlayer(player);

    const pips = LUCKY_FISH_COSTS.map((cost, index) => {
      const spent = index < placed;
      const isNext = next && next.index === index;
      return `
        <span class="ff-fish-pip ${spent ? 'ff-fish-pip--spent' : ''} ${isNext ? 'ff-fish-pip--next' : ''}"
              ${spent ? `style="background: var(--player-${player.color});"` : ''}
              title="${cost} coins${spent ? ' — spent' : (isNext ? ' — next for this player' : '')}">${cost}</span>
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
        <span>Lucky Fish — cost of your next fish</span>
      </div>
      ${rows}
    </div>
  `;
}

function renderMove3Panel(gameState, container, onPlayerAction) {
  const data = readModeData('move3Data');
  const movements = data.movements || [];
  const max = data.max || 3;
  const player = gameState.players[gameState.currentPlayerIndex];
  const coinsSpent = data.coinsSpent || 0;

  let moveList = '';
  if (movements.length === 0) {
    moveList = '<li class="ff-move-list-empty">No moves queued yet.</li>';
  } else {
    moveList = movements.map((m, idx) => {
      // R3: a free move is a run through your own network; a 1-coin move is a
      // single hop across one rival bridge, and the coin goes to its owner.
      const kind = m.cost === 0
        ? `your own bridges (${m.path.length - 1} bridge${m.path.length === 2 ? '' : 's'})`
        : `across ${m.tollOwner ? `${m.tollOwner}'s` : "a rival's"} bridge`;
      return `
        <li class="ff-move-list-item">
          <span class="ff-move-list-index">${idx + 1}.</span>
          <span class="ff-move-list-path">${describePath(m.path)} <em>${kind}</em></span>
          <span class="ff-move-list-cost">${describeToll(m.cost)}</span>
        </li>
      `;
    }).join('');
  }

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Move 3</span>
        <span class="ff-move-counter" id="move3Counter">${movements.length}/${max} moves used</span>
        <span class="ff-move-coins">
          Coins ${player.coins}${coinsSpent > 0 ? ` &rarr; ${player.coins - coinsSpent} (${coinsSpent} in tolls)` : ''}
        </span>
      </div>

      <div class="ff-action-panel-note">
        One movement is <strong>either</strong> a run through your own connected bridges — any
        length, free — <strong>or</strong> a single hop across <strong>one</strong> rival bridge,
        costing 1 coin paid to its owner. Crossing rival territory and continuing on the far side
        takes a separate movement for each leg.
      </div>

      <ol class="ff-move-list">${moveList}</ol>

      <div class="ff-action-panel-buttons">
        <button class="ff-panel-button ff-panel-button--primary" data-panel-action="move3Confirm">
          Confirm moves
        </button>
        <button class="ff-panel-button" data-panel-action="move3UndoLast" ${movements.length === 0 ? 'disabled' : ''}>
          Undo last move
        </button>
        <button class="ff-panel-button" data-panel-action="move3Cancel">Cancel</button>
      </div>
    </div>
  `;

  attachPanelButtons(container, onPlayerAction);
}

/**
 * Recruit workers (R7).
 *
 * Where a recruited worker may go depends entirely on HOW it was obtained, so
 * the panel has two shapes:
 *   'start'  — Crow bonus, private-goal bonus, medium-island pagoda reward:
 *              the worker goes on EITHER START ISLAND, player's choice.
 *   'bridge' — a water reward collected by a new bridge: the worker goes on
 *              either of the TWO ISLANDS THAT BRIDGE CONNECTS, player's choice.
 * The legal islands themselves are computed in main.js and arrive here in
 * `recruitData.legalIslands`; this only renders the count and the reason.
 */
function renderRecruitPanel(gameState, container, onPlayerAction) {
  const data = readModeData('recruitData');
  const count = data.count || 0;
  const placed = data.placed || 0;
  const player = gameState.players[gameState.currentPlayerIndex];
  const shortfall = (data.requested || count) > count;
  const legal = data.legalIslands || [];
  const isBridge = data.source === 'bridge';

  const where = isBridge
    ? `Water reward — place on either island the new bridge connects: <strong>${legal.join(' or ') || '—'}</strong>.`
    : `Place on either <strong>start island</strong> (${legal.join(' or ') || 'both are full'}).`;

  container.style.display = 'block';
  container.innerHTML = `
    <div class="ff-action-panel">
      <div class="ff-action-panel-header">
        <span class="ff-action-panel-title">Recruit workers</span>
        <span class="ff-move-counter" id="recruitCounter">${placed}/${count} placed</span>
        <span class="ff-move-coins">Personal supply: ${player.workersInPersonalSupply}</span>
      </div>

      <div class="ff-action-panel-note">
        ${where}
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

  // Islands occupy 3×3 grid cells
  const ISLAND_GRID_SIZE = 3;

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

  // Render island images: each island is 3×3 grid cells (square)
  for (const islandDef of board.islands) {
    const island = gameState.islands[islandDef.id];
    const xPx = island.x * cellSizePixels;
    const yPx = island.y * cellSizePixels;
    const sizePx = ISLAND_GRID_SIZE * cellSizePixels;

    const imagePath = `images/${island.tile.image}`;

    html += `
      <img src="${imagePath}"
           alt="${island.id}"
           style="
             position: absolute;
             left: ${xPx}px;
             top: ${yPx}px;
             width: ${sizePx}px;
             height: ${sizePx}px;
             object-fit: cover;
             object-position: center;
             pointer-events: none;
             image-rendering: pixelated;
             z-index: 1;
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
    // Bridge mode: waiting for source island - only show islands with current player's workers
    for (const islandDef of board.islands) {
      const workerCount = gameState.islands[islandDef.id].workers[currentPlayer.id] || 0;
      if (workerCount > 0) {
        selectableIslands.add(islandDef.id);
        // Don't add to islandsWithWorkers for bridge mode - we want selectable class, not has-worker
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
    for (const islandId of (recruitData.legalIslands || [])) {
      selectableIslands.add(islandId);
      islandsWithWorkers.add(islandId);
    }
  } else if (currentActionMode === 'pagoda') {
    // B4 — a pagoda may NEVER be built on a start island (§5.2). Starters are
    // rendered as illegal rather than simply inert, so a click explains itself.
    for (const islandDef of board.islands) {
      if (gameState.islands[islandDef.id].isStarter) {
        illegalIslands.add(islandDef.id);
      } else {
        selectableIslands.add(islandDef.id);
      }
    }
  } else if (currentActionMode === 'festival') {
    // Every non-starter island is a candidate; islands that fail one of the
    // four §5.4 requirements are marked illegal and explain themselves on click.
    for (const islandDef of board.islands) {
      const blocked = getFestivalBlockReason(gameState, islandDef.id, currentPlayer.id);
      if (blocked) {
        illegalIslands.add(islandDef.id);
      } else {
        selectableIslands.add(islandDef.id);
      }
    }
  }
  // Every other mode (publicGoal, privateGoal, crow, fish, bridgeMovement) is
  // driven from a panel, not from the board — deliberately no island targets.

  // Calculate sizing based on cell size for responsive scaling
  const floorSize = Math.max(8, Math.min(14, cellSizePixels * 0.22));
  const floorHeight = Math.round(floorSize * 0.55);
  const workerSize = Math.max(24, Math.min(39, cellSizePixels * 0.60));
  const sorinSize = Math.round(floorSize * 1.3);

  for (const islandDef of board.islands) {
    const island = gameState.islands[islandDef.id];
    const xPx = island.x * cellSizePixels;
    const yPx = island.y * cellSizePixels;
    const sizePx = ISLAND_GRID_SIZE * cellSizePixels;

    let islandClass = '';
    if (selectableIslands.has(island.id)) {
      if (islandsWithWorkers.has(island.id)) {
        islandClass = 'ff-island-overlay--has-worker';
      } else {
        islandClass = 'ff-island-overlay--selectable';
      }
    } else if (illegalIslands.has(island.id)) {
      islandClass = 'ff-island-overlay--illegal';
    }
    if (sourceIsland === island.id) {
      islandClass += ' ff-island-overlay--source';
    }

    const clickable = selectableIslands.has(island.id) || illegalIslands.has(island.id);

    html += `
      <div class="ff-island-overlay ${islandClass}" data-island-id="${island.id}" style="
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
      const delta = (move3Data.deltas || {})[island.id] || 0;

      if (island.id === move3Data.sourceIslandId) {
        html += `<div class="ff-move-badge ff-move-badge--source">MOVING FROM</div>`;
      } else if (destination) {
        const costClass = destination.cost === 0 ? 'ff-move-badge--free' : 'ff-move-badge--toll';
        html += `<div class="ff-move-badge ${costClass}" data-toll="${destination.cost}">${describeToll(destination.cost).toUpperCase()}</div>`;
      } else if (blocked) {
        const label = blocked.reason === 'full'
          ? `FULL (${blocked.cap})`
          : `${describeToll(blocked.cost).toUpperCase()} — CAN'T AFFORD`;
        html += `<div class="ff-move-badge ff-move-badge--blocked" data-blocked="${blocked.reason}">${label}</div>`;
      }

      if (delta !== 0) {
        html += `<div class="ff-move-delta">${delta > 0 ? '+' : ''}${delta}</div>`;
      }
    }

    // Bottom zone container (40% height) for pagoda and workers
    const bottomZoneTop = sizePx * 0.6;
    const bottomZoneHeight = sizePx * 0.4;

    html += `<div style="position: absolute; left: 0; top: ${bottomZoneTop}px; width: 100%; height: ${bottomZoneHeight}px; display: flex; gap: 4px; padding: 4px; box-sizing: border-box;">`;

    // Pagoda tower (left side, ~30% width)
    const pagodaWidth = sizePx * 0.3;
    html += `<div style="flex: 0 0 ${pagodaWidth}px; display: flex; flex-direction: column-reverse; align-items: center; justify-content: flex-end; gap: 1px;">`;

    // Render pagoda floors from bottom to top (visually)
    if (island.pagoda.floors.length > 0) {
      for (const floor of island.pagoda.floors) {
        const playerColor = gameState.players[floor.playerId].color;
        html += `
          <div style="
            width: ${floorSize}px;
            height: ${floorHeight}px;
            background: var(--player-${playerColor});
            border: 1px solid rgba(0,0,0,0.4);
          "></div>
        `;
      }

      // Sorin cap above the topmost floor
      if (island.pagoda.sorinCapped) {
        html += `
          <div style="
            font-size: ${sorinSize}px;
            color: var(--gold);
            line-height: 1;
            margin-top: 2px;
            text-shadow: 0 0 2px rgba(0,0,0,0.5);
          ">★</div>
        `;
      }
    }

    html += `</div>`;

    // Worker cluster (right side, ~60% width)
    const workerWidth = sizePx * 0.6;
    html += `<div style="flex: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-start; gap: 2px;">`;

    // Expand workers: { playerId: count } → flat array
    const workerArray = [];
    for (const playerId in island.workers) {
      const count = island.workers[playerId] || 0;
      for (let i = 0; i < count; i++) {
        workerArray.push(parseInt(playerId));
      }
    }

    // Render worker icons
    for (const playerId of workerArray) {
      const playerColor = gameState.players[playerId].color;
      html += `
        <img src="images/worker_${playerColor}.png"
             alt="Worker"
             style="
               width: ${workerSize}px;
               height: ${workerSize}px;
               flex-shrink: 0;
               object-fit: contain;
               object-position: center;
               image-rendering: pixelated;
             " />
      `;
    }

    html += `</div></div>`;

    html += `</div>`;
  }

  // Render bridge cells with icons
  for (const bridge of gameState.bridges) {
    const player = gameState.players[bridge.ownerId];
    const cells = bridge.cells || [];

    // Get color tint filter for this player
    const tintFilter = getPlayerColorTintFilter(player.color);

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
               opacity: 0.95;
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
        const isValid = isValidStartingLocation(gameState, actionModeData.fromIslandId, loc);
        if (!isValid) continue; // Only render valid locations

        const xPx = loc.x * cellSizePixels + cellSizePixels * 0.5;
        const yPx = loc.y * cellSizePixels + cellSizePixels * 0.5;

        const locSizePx = cellSizePixels * 0.6;
        html += `
          <div class="ff-starting-location"
               data-location-index="${startingLocations.indexOf(loc)}"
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
                 animation: ff-pulse-bridge 1.5s ease-in-out infinite;
               ">
            <img src="images/bridge.png"
                 alt="Bridge starting location"
                 style="
                   width: 100%;
                   height: 100%;
                   object-fit: contain;
                   filter: drop-shadow(0 0 4px rgba(255, 200, 0, 0.8));
                 " />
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

    // Calculate dialog position (center it on the board)
    const dialogWidth = 400;
    const dialogHeight = 280;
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
            <div style="color: var(--text); font-weight: bold; margin-bottom: 15px; font-size: 14px;">${bridgeMovementData.fromIslandId}</div>
            <div style="background: var(--bg-dark); padding: 15px 20px; border-radius: 4px; border: 1px solid var(--copper); min-width: 80px;">
              <div style="color: var(--cream); font-size: 24px; font-weight: bold;">${fromWorkerCount}</div>
              <div style="color: var(--copper); font-size: 11px; margin-top: 5px;">Workers</div>
            </div>
          </div>

          <!-- Movement controls -->
          <div style="display: flex; flex-direction: column; gap: 25px; align-items: center;">
            <!-- From → To -->
            <button class="ff-movement-btn" data-direction="fromTo" style="width: 40px; height: 40px; padding: 0; border: 2px solid var(--copper); background: var(--bg-dark); color: var(--copper); cursor: pointer; border-radius: 4px; font-size: 20px; font-weight: bold;">→</button>
            <!-- To → From -->
            <button class="ff-movement-btn" data-direction="toFrom" style="width: 40px; height: 40px; padding: 0; border: 2px solid var(--copper); background: var(--bg-dark); color: var(--copper); cursor: pointer; border-radius: 4px; font-size: 20px; font-weight: bold;">←</button>
          </div>

          <!-- To island -->
          <div style="text-align: center;">
            <div style="color: var(--text); font-weight: bold; margin-bottom: 15px; font-size: 14px;">${bridgeMovementData.toIslandId}</div>
            <div style="background: var(--bg-dark); padding: 15px 20px; border-radius: 4px; border: 1px solid var(--copper); min-width: 80px;">
              <div style="color: var(--cream); font-size: 24px; font-weight: bold;">${toWorkerCount}</div>
              <div style="color: var(--copper); font-size: 11px; margin-top: 5px;">Workers</div>
            </div>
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
 * lanes remain — `isValidStartingLocation()` below is what rules a lane out,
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

function isValidStartingLocation(gameState, sourceIslandId, startingLocation) {
  // Check if a bridge can be built from this starting location
  // It's valid if:
  // 1. It reaches another island via a valid board connection
  // 2. No existing bridge cells block the path
  // 3. No other bridge uses this starting location
  // 4. Player has enough coins (each cell costs $1)
  //
  // B10: note what is NOT checked — whether the connection already carries a
  // bridge. Up to 3 may share one, so a second and third lane are offered as
  // long as their own cells are clear. The engine rejects the 4th.
  const sourceIsland = gameState.board.islands.find(i => i.id === sourceIslandId);
  if (!sourceIsland) return false;

  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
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
        return false; // Starting location already in use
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
  let foundConnection = false;

  while (true) {
    currentX += dx;
    currentY += dy;

    const key = `${currentX},${currentY}`;
    if (visited.has(key)) break;
    visited.add(key);

    // Check if this cell is blocked by an existing bridge
    if (occupiedCells.has(key)) {
      return false; // Path is blocked
    }

    // Check if we've reached another island
    let hitIsland = false;
    for (const island of gameState.board.islands) {
      const { x: ix, y: iy } = island;
      if (currentX >= ix && currentX < ix + 3 && currentY >= iy && currentY < iy + 3) {
        if (island.id !== sourceIslandId) {
          // Check if a connection exists between source and destination
          const hasConnection = gameState.board.connections.some(
            c => (c.from === sourceIslandId && c.to === island.id) ||
                 (c.from === island.id && c.to === sourceIslandId)
          );
          if (hasConnection) {
            reachesIsland = true;
            foundConnection = true;
            hitIsland = true;
          }
        }
      }
    }

    if (reachesIsland) break; // Stop before entering the destination island

    // Add this cell to path
    pathCells.push({ x: currentX, y: currentY });

    // Stop if we're way out of bounds
    if (Math.abs(currentX) > 50 || Math.abs(currentY) > 50) break;
  }

  // Check if player has enough resources for this bridge (1 token and 1 coin per cell)
  const bridgeCost = pathCells.length;

  if (currentPlayer.bridgeTokensRemaining < bridgeCost) {
    return false; // Not enough bridge tokens
  }

  if (currentPlayer.coins < bridgeCost) {
    return false; // Not enough coins
  }

  return foundConnection;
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
      { key: 'fish',    label: 'Fish',    icon: 'fish', value: player.fish,
        title: 'Lucky Fish tokens' },
      { key: 'workers', label: 'Workers', icon: `worker_${player.color}`, value: player.workersInPersonalSupply,
        title: 'Workers in personal supply' },
      { key: 'bridges', label: 'Bridges', icon: 'bridge', value: player.bridgeTokensRemaining,
        title: 'Bridge tokens remaining' },
      { key: 'pagoda',  label: 'Pagoda',  icon: 'pagoda', value: player.pagodaFloorsRemaining,
        title: 'Pagoda floors remaining' },
    ];

    const statCells = stats.map(stat => `
      <div class="ff-pstat ff-pstat--${stat.key}" title="${stat.title}: ${stat.value}">
        <img class="ff-pstat-icon" src="images/icons/${stat.icon}.png" alt="" />
        <span class="ff-pstat-value">${stat.value}</span>
        <span class="ff-pstat-label">${stat.label}</span>
      </div>
    `).join('');

    html += `
      <div class="ff-player-panel ${activeClass}"
           style="--player-accent: var(--player-${player.color});
                  --player-tint: var(--player-${player.color}-tint);">
        <h4 style="color: var(--player-${player.color});">
          ${player.name}${isActive ? '<span class="ff-player-turn-tag">on turn</span>' : ''}
        </h4>
        <div class="ff-player-stats">${statCells}</div>
      </div>
    `;
  }

  html += '</div>';
  container.innerHTML = html;
}

function getPlayerColorTintFilter(playerColor) {
  // Map player colors to CSS filter combinations for tinting bridge cells
  const colorFilters = {
    red:    'hue-rotate(0deg) saturate(1.2) brightness(0.95)',
    blue:   'hue-rotate(220deg) saturate(1.2) brightness(0.85)',
    green:  'hue-rotate(130deg) saturate(1.2) brightness(0.90)',
    yellow: 'hue-rotate(50deg) saturate(1.3) brightness(0.95)',
    purple: 'hue-rotate(280deg) saturate(1.2) brightness(0.85)',
    orange: 'hue-rotate(30deg) saturate(1.3) brightness(0.95)',
  };

  return colorFilters[playerColor] || 'saturate(1.1) brightness(0.9)';
}

function renderRightPanel(gameState, container, onPlayerAction) {
  let html = '<h3 class="ff-column-title">Goals &amp; game state</h3><div class="ff-column-body">';

  html += `
    <div class="ff-game-state-strip">
      <div class="ff-stat">
        <span class="ff-stat-label">Sorin Supply:</span>
        <span class="ff-stat-value">${gameState.sorinSupply}</span>
      </div>
      <div class="ff-stat">
        <span class="ff-stat-label">Turn:</span>
        <span class="ff-stat-value">${gameState.turnCount}</span>
      </div>
    </div>
  `;

  html += renderGoalZone(gameState);

  html += '</div>';
  container.innerHTML = html;

  attachPanelButtons(container, onPlayerAction);
  attachGoalStackHandlers(container, onPlayerAction);
}

/**
 * The Goal Zone — the lower half of the physical board.
 *
 * Four public goal stacks (top card, threshold, VP, cards left and the CURRENT
 * PLAYER'S live progress toward the top card), the current human player's
 * private goal hand, the Crow's board space and the per-player Lucky Fish
 * tracks.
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

  // --- Public goal stacks ---
  html += `
    <section class="ff-goal-section ff-goal-section--public">
      <h3 class="ff-goal-section-head">
        <img class="ff-goal-section-icon" src="images/icons/goal_public.png" alt="" />
        <span class="ff-goal-section-title">Public Goals</span>
        <span class="ff-goal-section-tag">shared</span>
      </h3>
      <div class="ff-goal-zone-note">Anyone may claim these — progress shown for ${player.name}</div>
  `;

  gameState.publicGoalStacks.forEach((stack, index) => {
    const summary = summarisePublicStack(gameState, stack, player.id);

    if (!summary.card) {
      html += `
        <div class="ff-goal-stack ff-goal-stack--spent" data-stack-index="${index}">
          <div class="ff-goal-stack-top">
            <span class="ff-goal-stack-name">${stack.name}</span>
            <span class="ff-goal-badge ff-goal-badge--spent">CLEARED</span>
          </div>
          <div class="ff-goal-stack-text">All 6 cards claimed.</div>
          <div class="ff-goal-stack-foot">
            <span class="ff-goal-remaining">0 left</span>
          </div>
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
      ? (claimMode ? 'Click to claim this goal' : `Ready to claim — ${summary.text}`)
      : `Not met — ${summary.text}`;

    html += `
      <div class="${classes}" data-stack-index="${index}" title="${title}">
        <div class="ff-goal-stack-top">
          <span class="ff-goal-stack-name">${stack.name}</span>
          <span class="ff-goal-badge ${summary.met ? 'ff-goal-badge--met' : 'ff-goal-badge--unmet'}">
            ${summary.met ? 'READY' : 'NOT YET'}
          </span>
        </div>
        <div class="ff-goal-stack-text">${stack.text}</div>
        <div class="ff-goal-stack-target">
          <span class="ff-goal-threshold">${summary.card.label}</span>
          <span class="ff-goal-vp">${summary.card.vp} VP</span>
        </div>
        <div class="ff-goal-progress-bar">
          <span class="${summary.met ? 'ff-goal-progress-fill--met' : ''}"
                style="width: ${progressPercent(summary.progress)}%;"></span>
        </div>
        <div class="ff-goal-progress-text">${summary.text}</div>
        <div class="ff-goal-stack-foot">
          <span class="ff-goal-remaining">${stack.cards.length} card${stack.cards.length === 1 ? '' : 's'} left</span>
        </div>
      </div>
    `;
  });

  html += '</section>';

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

  // --- Crow board space ---
  html += `
    <section class="ff-goal-section ff-goal-section--crow">
      <h3 class="ff-goal-section-head">
        <img class="ff-goal-section-icon" src="images/icons/crow.png" alt="" />
        <span class="ff-goal-section-title">The Crow</span>
        <span class="ff-goal-section-tag">karasu</span>
      </h3>
  `;
  const holderIndex = gameState.crowHolder;
  const holder = holderIndex !== null && holderIndex !== undefined
    ? gameState.players[holderIndex]
    : null;
  const holdsIt = holder && holder.id === player.id;

  // R2: there is NO buyback. The Crow only leaves a player when a rival takes
  // it, so the board space carries the running cost rather than an exit button.
  html += `
    <div class="ff-crow-space ${holder ? 'ff-crow-space--held' : 'ff-crow-space--board'}">
      <div class="ff-crow-line">
        ${holder
          ? `Held by <strong style="color: var(--player-${holder.color});">${holder.name}</strong>`
          : 'Resting on its board space'}
      </div>
      <div class="ff-goal-zone-note">
        Needs ${CROW.entryRequirement}+ VP · costs −${CROW.takeCost} VP <em>every</em> take
        · +${CROW.incomePerTurn} coins at the start of each of the holder's turns
        · −${CROW.endGamePenalty} VP if still held at game end
      </div>
      ${holdsIt ? `
        <div class="ff-goal-zone-note ff-crow-cost">
          You hold it: +${CROW.incomePerTurn} coins each turn, but −${CROW.endGamePenalty} VP at
          the end unless someone takes it off you.
        </div>
      ` : ''}
    </div>
  `;

  html += '</section>';

  // The Lucky Fish track is not a goal — it is the price list for a side action,
  // so it lives beside the Lucky Fish button in the action column instead.

  return html;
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
 * `applyEndGameBonuses()` / `calculateFinalScores()` fill in:
 *   { chainLength, chainBonus, longestChainBonus, crowPenalty }
 * It is rendered defensively — if the engine has not populated it (an
 * abandoned game, an old save) the line simply omits the detail rather than
 * printing `undefined`.
 */
export function renderEndScreen(container, gameState, onRestart) {
  const scores = gameState.players.map(p => ({ ...p })).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;   // 1. most points
    return (b.coins || 0) - (a.coins || 0);              // 2. tie-break: most coins
  });

  // Everyone level with the leader on BOTH score and coins shares the victory
  const top = scores[0];
  const winners = scores.filter(p =>
    p.score === top.score && (p.coins || 0) === (top.coins || 0));
  const shared = winners.length > 1;

  const winnerLine = shared
    ? `🎉 <strong>Shared victory</strong> — ${winners.map(w => w.name).join(' &amp; ')} `
      + `tie on <strong>${top.score}</strong> VP and <strong>${top.coins || 0}</strong> coins! 🎉`
    : `🎉 <strong>${top.name}</strong> wins with <strong>${top.score}</strong> VP! 🎉`;

  const scoreLines = scores.map((p, idx) => {
    const eg = p.endGame || {};
    const detail = [];

    if (typeof eg.chainLength === 'number') {
      detail.push(`Longest own-bridge chain: <strong>${eg.chainLength}</strong> island${eg.chainLength === 1 ? '' : 's'}`
        + ` (+${eg.chainBonus || 0} VP)`);
    }
    if (eg.longestChainBonus) {
      detail.push(`<span class="ff-end-detail--bonus">Longest chain of all: +${eg.longestChainBonus} VP</span>`);
    }
    if (eg.crowPenalty) {
      detail.push(`<span class="ff-end-detail--penalty">Held the Crow: −${eg.crowPenalty} VP</span>`);
    }
    detail.push(`${p.coins || 0} coins`);

    // Rank number: players sharing the top line share rank 1
    const rank = shared && winners.some(w => w.id === p.id) ? '=1' : `${idx + 1}`;

    return `
      <div class="ff-score-line">
        <span class="ff-score-name">${rank}. ${p.name}</span>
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
