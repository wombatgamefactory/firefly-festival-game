/**
 * Board rendering and UI display
 * Handles SVG board visualization, player panels, goal cards
 */

import { getIsland, getWaterBonus } from '../engine/boards.js';
import { getWaterRewardTile, getTileSizeForBoard } from '../engine/water-bonuses.js';

export function renderGameScreen(container, gameState, onPlayerAction, onUndo) {
  const html = `
    <div class="ff-game">
      <!-- Left Panel: Player Info -->
      <div class="ff-left-panel" id="leftPanel"></div>

      <!-- Center: Board -->
      <div class="ff-board-area">
        <div style="display: flex; gap: 10px; margin-bottom: 10px;">
          <button onclick="document.getElementById('undoBtn').click()" class="ff-button-sm">Undo</button>
          <div id="turnInfo" style="flex: 1; padding: 10px; background: var(--bg-card); border-radius: 4px;"></div>
        </div>

        <!-- Action Menu -->
        <div class="ff-action-menu" id="actionMenu"></div>

        <!-- Action Mode Info -->
        <div id="actionModeInfo" style="display: none; padding: 10px; background: var(--bg-card); border-radius: 4px; color: var(--copper); font-weight: bold;"></div>

        <div class="ff-board-svg" id="boardSvg"></div>
      </div>

      <!-- Right Panel: Goals & Info -->
      <div class="ff-right-panel" id="rightPanel"></div>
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
    turnInfo.innerHTML = `
      <strong style="color: var(--cream);">
        ${currentPlayer.name}'s Turn
        ${!currentPlayer.isHuman ? '(AI)' : '(You)'}
      </strong>
    `;
  }

  // Render action menu
  const actionMenuEl = container.querySelector('#actionMenu');
  if (actionMenuEl) {
    renderActionMenu(gameState, actionMenuEl, container._onPlayerAction);
  }

  // Render board
  const boardSvg = container.querySelector('#boardSvg');
  boardSvg._onPlayerAction = container._onPlayerAction;
  renderBoardSimple(gameState, boardSvg);

  // Render player panels
  renderLeftPanel(gameState, container.querySelector('#leftPanel'));
  renderRightPanel(gameState, container.querySelector('#rightPanel'));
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

function renderActionMenu(gameState, container, onPlayerAction) {
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];

  const actions = [
    { id: 'bridge', label: 'Bridge', image: 'images/action_bridge.png' },
    { id: 'pagoda', label: 'Pagoda', image: 'images/action_build_pagoda.png' },
    { id: 'move3', label: 'Move 3', image: 'images/action_move_3.png' },
    { id: 'festival', label: 'Festival', image: 'images/action_festival.png' },
    { id: 'privateGoal', label: 'Private Goal', image: 'images/action_complete_goal_private.png' },
    { id: 'publicGoal', label: 'Public Goal', image: 'images/action_complete_goal_public.png' },
    { id: 'crow', label: 'Crow', image: 'images/action_raven.png' },
    { id: 'fish', label: 'Lucky Fish', image: 'images/action_lucky_fish.png' },
  ];

  let html = '<div class="ff-action-buttons">';

  for (const action of actions) {
    // Determine if action is available (all available for now, can be customized later)
    const isAvailable = true;
    const disabledClass = !isAvailable ? 'disabled' : '';

    html += `
      <button
        class="ff-action-button ${disabledClass}"
        data-action="${action.id}"
        title="${action.label}"
        ${!isAvailable ? 'disabled' : ''}
      >
        <img src="${action.image}" alt="${action.label}" class="ff-action-icon" />
        <span class="ff-action-label">${action.label}</span>
      </button>
    `;
  }

  html += '</div>';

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

  // Render water reward tiles: each occupies 1 grid cell with 80% scaled icon centered
  const iconScale = 0.8;
  const iconOffset = (1 - iconScale) / 2; // 10% margin on each side
  for (const waterBonus of board.waterBonuses) {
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

  // Determine which islands are selectable (especially for bridge mode with source selected)
  let selectableIslands = new Set();
  let islandsWithWorkers = new Set();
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
  } else if (currentActionMode) {
    // For other modes, all islands are selectable
    for (const islandDef of board.islands) {
      selectableIslands.add(islandDef.id);
    }
  }

  // Calculate sizing based on cell size for responsive scaling
  const floorSize = Math.max(8, Math.min(14, cellSizePixels * 0.22));
  const floorHeight = Math.round(floorSize * 0.55);
  const workerSize = Math.max(8, Math.min(13, cellSizePixels * 0.20));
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
    }
    if (sourceIsland === island.id) {
      islandClass += ' ff-island-overlay--source';
    }

    html += `
      <div class="ff-island-overlay ${islandClass}" data-island-id="${island.id}" style="
        position: absolute;
        left: ${xPx}px;
        top: ${yPx}px;
        width: ${sizePx}px;
        height: ${sizePx}px;
        cursor: ${selectableIslands.has(island.id) ? 'pointer' : 'default'};
      ">
    `;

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

    // Render worker circles
    for (const playerId of workerArray) {
      const playerColor = gameState.players[playerId].color;
      html += `
        <div style="
          width: ${workerSize}px;
          height: ${workerSize}px;
          border-radius: 50%;
          background: var(--player-${playerColor});
          border: 1px solid white;
          flex-shrink: 0;
        "></div>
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

  html += `</div></div>`;

  svgContainer.innerHTML = html;

  // Attach island overlay click handlers
  if (currentActionMode && svgContainer._onPlayerAction) {
    svgContainer.querySelectorAll('.ff-island-overlay--selectable, .ff-island-overlay--has-worker').forEach(overlay => {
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
    svgContainer.querySelectorAll('.ff-starting-location').forEach(loc => {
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
}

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
  let html = '<div style="padding: 10px;">';

  html += '<h3>Players</h3>';

  for (const player of gameState.players) {
    const isActive = player.id === gameState.currentPlayerIndex;
    const activeClass = isActive ? 'ff-player-panel--active' : '';

    html += `
      <div class="ff-player-panel ${activeClass}">
        <h4 style="color: var(--player-${player.color});">${player.name}</h4>
        <div class="ff-stat">
          <span class="ff-stat-label">Score:</span>
          <span class="ff-stat-value">${player.score}</span>
        </div>
        <div class="ff-stat">
          <span class="ff-stat-label">Coins:</span>
          <span class="ff-stat-value">${player.coins}</span>
        </div>
        <div class="ff-stat">
          <span class="ff-stat-label">Fish:</span>
          <span class="ff-stat-value">${player.fish}</span>
        </div>
        <div class="ff-stat">
          <span class="ff-stat-label">Workers:</span>
          <span class="ff-stat-value">${player.workersInPersonalSupply}</span>
        </div>
        <div class="ff-stat">
          <span class="ff-stat-label">Bridges:</span>
          <span class="ff-stat-value">${player.bridgeTokensRemaining}</span>
        </div>
        <div class="ff-stat">
          <span class="ff-stat-label">Pagoda:</span>
          <span class="ff-stat-value">${player.pagodaFloorsRemaining}</span>
        </div>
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

function renderRightPanel(gameState, container) {
  let html = '<div style="padding: 10px;">';

  html += '<h3>Game State</h3>';

  html += `
    <div class="ff-stat">
      <span class="ff-stat-label">Sorin Supply:</span>
      <span class="ff-stat-value">${gameState.sorinSupply}</span>
    </div>
    <div class="ff-stat">
      <span class="ff-stat-label">Turn:</span>
      <span class="ff-stat-value">${gameState.turnCount}</span>
    </div>
  `;

  if (gameState.crowHolder !== null) {
    const holder = gameState.players[gameState.crowHolder];
    html += `
      <div class="ff-stat" style="color: var(--copper);">
        <span class="ff-stat-label">Crow Held By:</span>
        <span class="ff-stat-value">${holder.name}</span>
      </div>
    `;
  }

  html += '<h3 style="margin-top: 20px;">Public Goals</h3>';
  for (const stack of gameState.publicGoalStacks) {
    html += `
      <div class="ff-goal-stack">
        <strong>${stack.type}</strong><br/>
        Cards remaining: ${stack.cards.length}
      </div>
    `;
  }

  html += '</div>';
  container.innerHTML = html;
}

export function renderEndScreen(container, gameState, onRestart) {
  // Calculate final scores with bonuses
  const scores = gameState.players.map(p => ({ ...p })).sort((a, b) => b.score - a.score);

  const winner = scores[0];

  const html = `
    <div class="ff-end-screen">
      <div class="ff-end-content">
        <h1>Game Over!</h1>
        <div class="ff-winner">
          🎉 <strong>${winner.name}</strong> wins with <strong>${winner.score}</strong> VP! 🎉
        </div>

        <div class="ff-scores">
          ${scores.map((p, idx) => `
            <div class="ff-score-line">
              <span>${idx + 1}. ${p.name}</span>
              <span class="ff-score-vp">${p.score} VP</span>
            </div>
          `).join('')}
        </div>

        <button onclick="document.getElementById('restartBtn').click()">Play Again</button>
      </div>
    </div>

    <button id="restartBtn" style="display: none;" onclick=""></button>
  `;

  container.innerHTML = html;

  container.querySelector('#restartBtn').onclick = onRestart;
}
