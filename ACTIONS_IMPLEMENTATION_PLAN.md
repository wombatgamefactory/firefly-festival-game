# Firefly Festival — Actions Implementation Plan

**Objective:** Implement each of the 8 player actions one at a time, in the order below, allowing each to be tested in isolation before moving to the next.

**Implementation Order:**
1. Build a Bridge
2. Build a Pagoda
3. Move 3
4. Hold a Festival
5. Complete a Public Goal
6. Complete a Private Goal
7. Crow (Karasu)
8. Lucky Fish

---

## Overview: Current State

### What Already Exists

✅ **Engine logic (src/engine/game.js):**
- All 8 action functions are written with core game logic
- `buildBridge()`, `buildPagoda()`, `holdFestival()`, `move3()`, `completePublicGoal()`, `completePrivateGoal()`, `takeCrowGoal()`, `spendLuckyFish()`
- All functions mutate gameState directly and set `turnState.mainActionDone` or `sideActionDone`
- `getValidActions()` computes legal actions per turn

✅ **UI framework (src/ui/main.js & src/ui/board-render.js):**
- Action menu with 8 buttons renders on every game display
- Island click wiring for action modes (pagoda, festival partially work)
- Action mode state machine in `main.js` (currentActionMode + actionModeData)
- `executeAction()` dispatcher for actions → engine functions
- Undo system (JSON snapshot push/pop)

✅ **Setup & display:**
- Player setup screen
- Game board render with islands, bridges, workers, pagodas
- Player panel (score, coins, fish, workers)
- Right panel (Sorin supply, turn count, crow holder, goal stacks)

### What Is Broken or Missing

❌ **UI flows missing entirely:**
- Move 3: shows alert
- Complete Public Goal: shows alert
- Complete Private Goal: shows alert
- Crow: shows alert
- Lucky Fish: shows alert

⚠️ **Bridge needs fixing:**
- Current UI mode sets `actionModeData.selectedIslandId` (one island)
- `completeActionMode` expects `actionModeData.selectedConnectionId`
- Need a two-step or multi-step flow: source island → valid connections → destination island → connection ID

⚠️ **Engine bugs to fix along the way:**
1. `crowPenaltyPaid` is a `Set()` — becomes `{}` after JSON undo (fix → array)
2. `validateWorkerPath` reads `destIsland.workerCap` which doesn't exist on island objects (fix → lookup in `ISLAND_SIZES`)
3. `getIslandMajority` connection ID parsing is fragile (split on `-` works for now but could be more robust)
4. `calculateFireflyBonus` uses `bridge.connectionId.includes(festivalIslandId)` — fragile string match
5. Festival scoring iterates only islands with workers; should count all players' pieces

⚠️ **Action menu legality:**
- All 8 buttons hard-coded `isAvailable = true`
- Should be disabled based on game state (turn phase, legal moves available, etc.)

---

## Action 1: Build a Bridge

**Engine:** `buildBridge(state, connectionId, workerMovements)`  
**Files to Modify:** `src/ui/main.js`, `src/ui/board-render.js`

### What the Engine Does

```js
buildBridge(gameState, connectionId, workerMovements = [])
```

- **Requires:** Player has worker on at least one of the two islands; no bridge exists on this connection; player has bridge tokens
- **Action:** Places a bridge piece, deducts token from player, collects water bonuses on the connection, optionally moves workers across the new bridge
- **Sets:** `turnState.mainActionDone = true`

### Current UI State

- Bridge action mode clicks one island and stores `actionModeData.selectedIslandId`
- But `completeActionMode` expects `actionModeData.selectedConnectionId` (the board connection ID like `'S1-A'`)
- Mismatch → bridge doesn't actually build

### What Needs to Change

#### main.js: Two-Step Selection Flow

```js
case 'bridge':
  if (!actionModeData.fromIslandId) {
    // First click: select source island
    actionModeData.fromIslandId = action.islandId;
    setActionModeInfo('bridge', `Selected ${action.islandId}. Click a connected island.`);
    updateGameDisplay(gameState);
    return;
  } else {
    // Second click: select destination island
    const connectionId = findConnectionBetween(gameState, actionModeData.fromIslandId, action.islandId);
    if (!connectionId) {
      alert('No valid connection between these islands');
      return;
    }
    actionModeData.selectedConnectionId = connectionId;
    actionModeData.selectedIslandId = action.islandId; // For highlighting
    completeActionMode();
    return;
  }
```

**Helper function:**
```js
function findConnectionBetween(gameState, islandIdA, islandIdB) {
  return gameState.board.connections.find(
    c => (c.from === islandIdA && c.to === islandIdB) ||
         (c.from === islandIdB && c.to === islandIdA)
  )?.id;
}
```

#### board-render.js: Highlight Valid Connections

In `renderBoardSimple`, when `getActionModeInfo() === 'bridge'`:

- Get `actionModeData.fromIslandId` from the action mode info
- If set, **highlight only islands directly connected by a valid (non-crossing) bridge** to the source island
- These highlighted islands are clickable destination targets

```js
const bridgeSourceId = /* get from action mode info somehow */;
if (bridgeSourceId) {
  // Highlight islands connected to bridgeSourceId
  const adjacentIslands = findAdjacentIslands(gameState, bridgeSourceId);
  // Apply CSS class ff-island-overlay--target to those islands in the rendered HTML
}
```

#### Remaining Bug

`wouldBridgeCross()` always returns `false` — this means the legality check doesn't work. For now, **defer fixing this** (crossings are geometrically complex). Just avoid crossing visually in tests.

### How to Test

1. Start a game with 2 players
2. Players are placed on starter islands (S1 and S2)
3. Click "Bridge" button
4. Click island S1 (or whichever starter the current player is on)
   - Message updates: "Selected S1. Click a connected island."
   - Valid adjacent islands highlight
5. Click an adjacent island (e.g., A)
   - Bridge line appears between S1 and A in the player's colour
   - Bridge token count decreases in left panel

✅ **Passes if:** Bridge appears with correct colour, token count decreases, turn can end.

---

## Action 2: Build a Pagoda

**Engine:** `buildPagoda(state, islandId)`  
**Files to Modify:** `src/engine/game.js` (bug fix), `src/ui/board-render.js` (legality)

### What the Engine Does

```js
buildPagoda(gameState, islandId)
```

- **Requires:** Player has worker on island; pagoda not capped with Sorin; height < 5 floors; player has pagoda floors remaining
- **Action:** Adds a floor to the island's pagoda, deducts floor from player, gives player coin reward based on island size
- **Sets:** `turnState.mainActionDone = true`

### Current UI State

- Clicking an island in pagoda mode calls `buildPagoda(state, islandId)` ✓
- All islands are highlighted (no filtering)
- Pagoda floor count badge updates ✓
- Coins awarded ✓

### Bugs to Fix

**Bug 1: `getIslandMajority` fragile ID parsing**

In `getIslandMajority`, when counting bridges:
```js
const from = bridge.connectionId.split('-')[0];  // Assumes single '-' separator
const to = bridge.connectionId.split('-')[1];
```

This works for current IDs like `'S1-A'`, `'A-B'` but if an island were named with a `-` it'd break.

**Fix:** Use `getConnection()` helper:
```js
for (const bridge of gameState.bridges) {
  const conn = getConnection(gameState, bridge.connectionId);
  if (conn.from === islandId || conn.to === islandId) {
    pieces[bridge.ownerId] = (pieces[bridge.ownerId] || 0) + 1;
  }
}
```

### What Needs to Change

#### src/ui/board-render.js: Only Highlight Valid Islands

In `renderBoardSimple`, when `getActionModeInfo() === 'pagoda'`:

- Filter the `ff-island-overlay--selectable` class to only islands where a pagoda action is legal
- An island is legal for pagoda if:
  - NOT a starter island
  - Player has ≥ 1 worker on it
  - Pagoda not capped (`!island.pagoda.sorinCapped`)
  - Pagoda height < 5 floors
  - Player has pagoda floors remaining (`player.pagodaFloorsRemaining > 0`)

```js
// In the island overlay rendering loop:
const canBuildPagoda = !island.isStarter &&
  (island.workers[currentPlayer.id] || 0) > 0 &&
  !islandState.pagoda.sorinCapped &&
  islandState.pagoda.floors.length < 5 &&
  currentPlayer.pagodaFloorsRemaining > 0;

const selectableClass = canBuildPagoda ? 'ff-island-overlay--selectable' : '';
```

#### src/ui/board-render.js: Action Menu Button Legality

In `renderActionMenu`, disable the Pagoda button if no valid pagoda moves exist:

```js
// Check if any valid pagoda action exists
let canBuildPagoda = false;
if (!currentPlayer.turnState.mainActionDone && currentPlayer.pagodaFloorsRemaining > 0) {
  for (const islandId in gameState.islands) {
    const island = getIsland(gameState.board, islandId);
    const islandState = gameState.islands[islandId];
    if (!island.isStarter &&
        (islandState.workers[currentPlayer.id] || 0) > 0 &&
        !islandState.pagoda.sorinCapped &&
        islandState.pagoda.floors.length < 5) {
      canBuildPagoda = true;
      break;
    }
  }
}
```

### How to Test

1. Ensure a player has a worker on a non-starter island (A, B, etc.)
2. Click "Pagoda" button
3. Only valid islands light up (islands with worker, pagoda not capped)
4. Click an island
   - Pagoda floor count badge increments by 1
   - Player's coin count increases (by 1–3 depending on island size)
5. Click Pagoda again
   - If same island hasn't been capped, floor count increments again
   - After 5 floors added, island becomes unselectable (would be capped by festival)

✅ **Passes if:** Floor count increments correctly, coins awarded, unselectable once full.

---

## Action 3: Move 3

**Engine:** `move3(state, movements)` where `movements = [{path: [islandId, ...], ...}, ...]`  
**Files to Modify:** `src/engine/game.js` (bug fix), `src/ui/main.js`, `src/ui/board-render.js`

### What the Engine Does

```js
move3(gameState, movements)
```

- **Requires:** Up to 3 movements provided; each movement has a valid path; path is connected by bridges; player can afford tolls
- **Action:** For each movement, deduct worker from source island, add worker to destination, pay tolls to bridge owners
- **Sets:** `turnState.mainActionDone = true`

### Current Bug

`validateWorkerPath` reads `destIsland.workerCap` but island objects don't have this property. It's in `ISLAND_SIZES` in rules.js.

**Fix in src/engine/game.js:**
```js
// OLD (line 710):
if (destWorkerCount > destIsland.workerCap)

// NEW:
const islandSize = destIsland.tile.size; // 'small', 'medium', or 'large'
const workerCap = ISLAND_SIZES[islandSize].workerCap;
if (destWorkerCount > workerCap)
```

Import `ISLAND_SIZES` from rules.js at the top:
```js
import { ..., ISLAND_SIZES, ... } from './rules.js';
```

### What Needs to Change

#### src/ui/main.js: Multi-Step Selection

Add state to `actionModeData`:
```js
case 'move3':
  if (!actionModeData.phase) {
    actionModeData.phase = 'selectSource';
    actionModeData.movements = [];
    setActionModeInfo('move3', 'Click a worker to move (0/3 movements). Click "Done" when finished.');
    updateGameDisplay(gameState);
    return;
  }
  
  if (action.type === 'selectIsland') {
    if (actionModeData.phase === 'selectSource') {
      // Check if island has player's workers
      const workers = gameState.islands[action.islandId].workers[currentPlayer.id] || 0;
      if (workers === 0) {
        alert('No workers on this island');
        return;
      }
      actionModeData.sourceIslandId = action.islandId;
      actionModeData.phase = 'selectDest';
      setActionModeInfo('move3', `Moving from ${action.islandId}. Click destination island.`);
      updateGameDisplay(gameState);
      return;
    } else if (actionModeData.phase === 'selectDest') {
      // Validate path exists
      const path = findBridgePath(gameState, actionModeData.sourceIslandId, action.islandId);
      if (!path) {
        alert('No bridge path connects these islands');
        return;
      }
      actionModeData.movements.push({ path });
      actionModeData.phase = 'selectSource';
      actionModeData.sourceIslandId = null;
      if (actionModeData.movements.length >= 3) {
        setActionModeInfo('move3', `3/3 movements. Click "Done" to apply.`);
      } else {
        setActionModeInfo('move3', `Click a worker (${actionModeData.movements.length}/3 movements).`);
      }
      updateGameDisplay(gameState);
      return;
    }
  }
  break;
```

**Helper function:**
```js
function findBridgePath(gameState, fromIsland, toIsland) {
  // Simple BFS: find path of islands connected by bridges to current player or opponent
  // Returns [fromIsland, ..., toIsland] or null if no path
  const visited = new Set();
  const queue = [[fromIsland]];
  
  while (queue.length > 0) {
    const path = queue.shift();
    const current = path[path.length - 1];
    
    if (current === toIsland) return path;
    if (visited.has(current)) continue;
    visited.add(current);
    
    // Find all adjacent islands via bridges
    for (const bridge of gameState.bridges) {
      const conn = getConnection(gameState, bridge.connectionId);
      if (!conn) continue;
      
      let nextIsland = null;
      if (conn.from === current && !visited.has(conn.to)) nextIsland = conn.to;
      if (conn.to === current && !visited.has(conn.from)) nextIsland = conn.from;
      
      if (nextIsland) {
        queue.push([...path, nextIsland]);
      }
    }
  }
  
  return null;
}
```

#### src/ui/board-render.js: Highlight Reachable Islands

In `renderBoardSimple`, when in `move3` mode:

- **If phase === 'selectSource':** Highlight only islands with current player's workers
- **If phase === 'selectDest':** Highlight only islands reachable via bridge path from the source island

```js
const actionMode = getActionModeInfo();
let selectableIslands = new Set();

if (actionMode === 'move3') {
  const actionModeData = /* get from somewhere */; // Problem: this is in main.js
  
  if (actionModeData.phase === 'selectSource') {
    // Islands with player's workers
    for (const islandId in gameState.islands) {
      const island = gameState.islands[islandId];
      if ((island.workers[currentPlayer.id] || 0) > 0) {
        selectableIslands.add(islandId);
      }
    }
  } else if (actionModeData.phase === 'selectDest') {
    // Reachable islands from source
    const reachable = findReachableIslands(gameState, actionModeData.sourceIslandId);
    selectableIslands = new Set(reachable);
  }
}
```

**Problem:** `actionModeData` lives in `main.js`, but `renderBoardSimple` in `board-render.js` doesn't have access.

**Solution:** Pass action mode data through game state or globals, or store in a persistent data attribute on the action mode info div.

Easiest hack: Store in `data-action-mode-data` on the actionModeInfo div as JSON.

```js
// In main.js when setting action mode:
document.getElementById('actionModeInfo').dataset.actionModeData = JSON.stringify(actionModeData);

// In board-render.js:
const modeInfo = document.getElementById('actionModeInfo');
const actionModeData = JSON.parse(modeInfo.dataset.actionModeData || '{}');
```

#### src/ui/board-render.js: "Done Moving" Button

Add an inline button to the actionModeInfo bar to finish the move:

```js
if (actionMode === 'move3') {
  modeInfo.innerHTML = `
    <span>${actionModeData.movements?.length || 0}/3 movements</span>
    <button onclick="...">Done Moving</button>
  `;
}
```

When clicked, call `onPlayerAction({ type: 'doneMove3' })` to trigger `completeActionMode()`.

### How to Test

1. Click "Move 3" button
2. Instruction shows: "Click a worker to move (0/3)"
3. Click an island with your workers
4. Reachable islands highlight (connected via any bridge)
5. Click a reachable destination
   - Movement added to list
   - Count updates to "1/3 movements"
   - Instruction resets to "Click a worker"
6. Repeat 2–3 times, click "Done Moving"
   - Worker counts on both islands update
   - If you crossed an opponent's bridge, coins paid to them
7. Right panel shows updated worker counts

✅ **Passes if:** Worker moved correctly, tolls paid, worker count badges update.

---

## Action 4: Hold a Festival

**Engine:** `holdFestival(state, islandId)`  
**Files to Modify:** `src/engine/game.js` (bug fixes), `src/ui/board-render.js` (legality)

### What the Engine Does

```js
holdFestival(gameState, islandId)
```

- **Requires:** Not a starter island; player has worker on it; player has majority or tie on pieces (bridges + pagodas + workers)
- **Action:** All players score VP for their pieces on the festival island + Firefly bonus for adjacent islands, Sorin cap placed, fish refilled
- **Sets:** `turnState.mainActionDone = true`, checks end game

### Bugs to Fix

**Bug 1: `getIslandMajority` fragile connection ID parsing**

Already documented in Action 2. Apply the same fix here.

**Bug 2: `calculateFireflyBonus` uses `.includes()` — fragile string match**

```js
// OLD (line 660):
if (bridge.connectionId.includes(festivalIslandId))

// NEW:
const conn = getConnection(gameState, bridge.connectionId);
if (conn.from === festivalIslandId || conn.to === festivalIslandId)
```

**Bug 3: Festival scoring only counts workers, bridges/pagodas may belong to players with no workers on the island**

```js
// OLD (lines 276–283):
for (const playerIdx of Object.keys(islandState.workers)) {
  const pidx = parseInt(playerIdx);
  // ... count bridges, pagodas
}

// NEW: Iterate all players
for (let pidx = 0; pidx < gameState.players.length; pidx++) {
  let bridges = gameState.bridges.filter(b => b.ownerId === pidx && 
    // check if bridge touches festival island
  ).length;
  let pagodas = islandState.pagoda.floors.filter(f => f.playerId === pidx).length;
  let workers = islandState.workers[pidx] || 0;
  let pieces = bridges + pagodas + workers;
  vpScored[pidx] += pieces * islandState.tile.vp;
}
```

### What Needs to Change

#### src/ui/board-render.js: Action Menu Legality

In `renderActionMenu`, disable the Festival button if no valid festival moves:

```js
let canHoldFestival = false;
if (!currentPlayer.turnState.mainActionDone) {
  for (const islandId in gameState.islands) {
    const island = getIsland(gameState.board, islandId);
    const islandState = gameState.islands[islandId];
    if (!island.isStarter && (islandState.workers[currentPlayer.id] || 0) > 0) {
      const majority = getIslandMajority(gameState, islandId);
      if (majority.ownerId === currentPlayer.id) {
        canHoldFestival = true;
        break;
      }
    }
  }
}
```

#### src/ui/board-render.js: Highlight Valid Islands

In `renderBoardSimple`, when in `festival` mode, only highlight islands where the festival action is legal.

```js
const selectableIslands = new Set();
if (actionMode === 'festival') {
  for (const islandId in gameState.islands) {
    const island = getIsland(gameState.board, islandId);
    const islandState = gameState.islands[islandId];
    if (!island.isStarter && (islandState.workers[currentPlayer.id] || 0) > 0) {
      const majority = getIslandMajority(gameState, islandId);
      if (majority.ownerId === currentPlayer.id) {
        selectableIslands.add(islandId);
      }
    }
  }
}
```

### How to Test

1. Build a network and collect workers on a non-starter island (e.g., A)
2. Ensure you have the majority of pieces on that island (workers + pagoda floors)
3. Click "Festival" button
4. Only majority islands highlight
5. Click an island
   - Festival is held
   - All players' scores update in the left panel
   - Sorin supply decrements (right panel)
   - Fish count refilled to 3 for players with workers on that island
   - Right panel updates

✅ **Passes if:** Scores update correctly, Sorin decrements, fish refilled.

---

## Action 5: Complete a Public Goal

**Engine:** `completePublicGoal(state, stackIndex)`  
**Files to Modify:** `src/ui/main.js`, `src/ui/board-render.js`

### What the Engine Does

```js
completePublicGoal(gameState, stackIndex)
```

- **Requires:** Stack has cards remaining; player meets goal condition (TODO: implement condition checking)
- **Action:** Adds VP to player, applies reward tile (coins, pagoda floor, recruit, or move bonus), removes card from stack
- **Sets:** `turnState.sideActionDone = true`, checks end game

### Reward Tile Handling

- `coins3`: Adds 3 coins immediately ✓
- `pagoda1`: Adds 1 pagoda floor ✓
- `recruit2`: No-op in engine; UI must enter recruit mode
- `move3`: No-op in engine; UI must enter bonus move3 mode

### What Needs to Change

#### src/ui/board-render.js: Add Public Goal Panel

Create a new render function:

```js
function renderPublicGoalPanel(gameState, container, onGoalSelected) {
  let html = '<div class="ff-goal-panel"><h3>Public Goals</h3>';
  
  for (let i = 0; i < gameState.publicGoalStacks.length; i++) {
    const stack = gameState.publicGoalStacks[i];
    const card = stack.cards[0];
    const isAvailable = card ? true : false;
    
    html += `
      <div class="ff-goal-option" onclick="${isAvailable ? `onGoalSelected(${i})` : ''}">
        <strong>${stack.type}</strong><br/>
        ${card ? `${card.vp} VP — ${card.condition}` : 'Cards exhausted'}
      </div>
    `;
  }
  
  html += '</div>';
  container.innerHTML = html;
}
```

Export this function.

#### src/ui/main.js: Public Goal Mode

In `onPlayerAction`:

```js
case 'publicGoal':
  if (!currentActionMode) {
    currentActionMode = 'publicGoal';
    const goalPanel = document.getElementById('goalPanel') || document.createElement('div');
    goalPanel.id = 'goalPanel';
    document.body.appendChild(goalPanel); // Or insert into a modal container
    renderPublicGoalPanel(gameState, goalPanel, onPublicGoalSelected);
    setActionModeInfo('publicGoal', 'Select a goal to complete');
    updateGameDisplay(gameState);
    return;
  }
  break;
```

Add helper:

```js
function onPublicGoalSelected(stackIndex) {
  pushUndoSnapshot();
  
  try {
    const stack = gameState.publicGoalStacks[stackIndex];
    if (!stack || stack.cards.length === 0) {
      alert('No cards in this stack');
      return;
    }
    
    completePublicGoal(gameState, stackIndex);
    
    // Handle reward tile
    const rewardTile = stack.rewardTile;
    if (rewardTile === 'recruit2') {
      // Enter recruit mode
      startRecruitMode(2, () => {
        setActionModeInfo(null);
        updateGameDisplay(gameState);
      });
      return;
    } else if (rewardTile === 'move3') {
      // Trigger bonus move3 action
      // Set flag and enter move3 mode
      actionModeData.isBonus = true;
      actionModeData.phase = 'selectSource';
      currentActionMode = 'move3';
      setActionModeInfo('move3', 'Bonus Move 3 (from goal reward). Click a worker.');
      updateGameDisplay(gameState);
      return;
    }
    
    // Coins/pagoda handled by engine
    setActionModeInfo(null);
    currentActionMode = null;
    updateGameDisplay(gameState);
  } catch (e) {
    alert(e.message);
    undoStack.pop();
  }
}
```

### How to Test

1. Click "Public Goal" button
2. Panel appears showing 8 stacks with top card VP and conditions
3. Click a stack (e.g., "Coins: 3 VP")
4. Card removed from the right panel's "Cards remaining" count
5. Player's score increases by the card's VP
6. If reward is `coins3`, coins increase by 3
7. If reward is `recruit2`, UI enters recruit mode for 2 workers

✅ **Passes if:** VP awarded, card count decreases, reward applied.

---

## Action 6: Complete a Private Goal

**Engine:** `completePrivateGoal(state, goalIndex, rewardChoice)`  
**Files to Modify:** `src/ui/main.js`, `src/ui/board-render.js`

### What the Engine Does

```js
completePrivateGoal(gameState, goalIndex, rewardChoice)
```

- **Requires:** Goal exists in player's private goals; player meets condition (TODO: implement)
- **Action:** Adds VP, gives either 2 coins or 1 worker to supply, removes goal from list
- **Sets:** `turnState.sideActionDone = true`

### What Needs to Change

#### src/ui/board-render.js: Add Private Goal Panel

```js
function renderPrivateGoalPanel(player, container, onGoalSelected) {
  let html = '<div class="ff-private-goal-panel"><h3>My Private Goals</h3>';
  
  for (let i = 0; i < player.privateGoals.length; i++) {
    const goal = player.privateGoals[i];
    html += `
      <div class="ff-goal-option" onclick="onGoalSelected(${i})">
        ${goal.vp} VP — ${goal.condition}
      </div>
    `;
  }
  
  html += '</div>';
  container.innerHTML = html;
}
```

#### src/ui/main.js: Private Goal Mode

```js
case 'privateGoal':
  if (!currentActionMode) {
    currentActionMode = 'privateGoal';
    const panel = document.getElementById('privateGoalPanel') || document.createElement('div');
    panel.id = 'privateGoalPanel';
    renderPrivateGoalPanel(gameState.players[gameState.currentPlayerIndex], panel, onPrivateGoalSelected);
    setActionModeInfo('privateGoal', 'Select a goal. You will choose a reward next.');
    updateGameDisplay(gameState);
    return;
  }
  break;
```

```js
function onPrivateGoalSelected(goalIndex) {
  pushUndoSnapshot();
  
  try {
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    const goal = currentPlayer.privateGoals[goalIndex];
    
    if (!goal) {
      alert('Goal not found');
      return;
    }
    
    // Show choice prompt
    const choice = confirm('Choose reward: OK for 2 Coins, Cancel for 1 Worker');
    const rewardChoice = choice ? 'coins' : 'worker';
    
    completePrivateGoal(gameState, goalIndex, rewardChoice);
    
    if (rewardChoice === 'worker') {
      // Enter recruit mode for 1 worker
      startRecruitMode(1, () => {
        setActionModeInfo(null);
        currentActionMode = null;
        updateGameDisplay(gameState);
      });
    } else {
      setActionModeInfo(null);
      currentActionMode = null;
      updateGameDisplay(gameState);
    }
  } catch (e) {
    alert(e.message);
    undoStack.pop();
  }
}
```

### How to Test

1. Click "Private Goal" button
2. Panel shows your 2 private goal cards
3. Click one
4. Prompt: "Choose reward: OK for 2 Coins, Cancel for 1 Worker"
5. Pick Coins → 2 coins added, goal removed
6. Pick Worker → enter recruit mode, place 1 worker on an occupied island, worker count in supply decreases

✅ **Passes if:** VP awarded, reward given, goal card removed.

---

## Action 7: Crow (Karasu)

**Engine:** `takeCrowGoal(state, bonusChoice)` and `spendCoinsReturnCrow(state)`  
**Files to Modify:** `src/engine/game.js` (bug fix), `src/ui/main.js`, `src/ui/board-render.js`

### What the Engine Does

```js
takeCrowGoal(gameState, bonusChoice)  // bonusChoice = 'recruit2' | 'coins3'
```

- **Requires:** None (crow is always takeable, even if another player holds it)
- **Action:** 
  - If taking for first time: -4 VP penalty
  - If already holding: no penalty, just bonus
  - Removes from previous holder (if any)
  - Assigns to current player
  - Grants bonus (2 workers or 3 coins)
- **Sets:** `turnState.sideActionDone = true`

### Bug to Fix

`crowPenaltyPaid` is a `Set()` — it becomes `{}` when JSON-stringified for undo.

**Fix in src/engine/game.js:**

```js
// In createGame:
crowPenaltyPaid: [],  // Array instead of Set

// In takeCrowGoal:
const isFirstTime = !gameState.crowPenaltyPaid.includes(player.id) && gameState.crowHolder !== player.id;
if (isFirstTime) {
  player.score -= CROW.firstTimePenalty;
  gameState.crowPenaltyPaid.push(player.id);  // .push() instead of .add()
}
```

### What Needs to Change

#### src/ui/main.js: Crow Choice Prompt

```js
case 'crow':
  if (!currentActionMode) {
    currentActionMode = 'crow';
    // Show inline choice (not a board mode)
    const choice = confirm('Choose bonus: OK for Recruit 2, Cancel for Gain 3 Coins');
    const bonusChoice = choice ? 'recruit2' : 'coins3';
    
    try {
      pushUndoSnapshot();
      takeCrowGoal(gameState, bonusChoice);
      
      if (bonusChoice === 'recruit2') {
        startRecruitMode(2, () => {
          setActionModeInfo(null);
          currentActionMode = null;
          updateGameDisplay(gameState);
        });
      } else {
        setActionModeInfo(null);
        currentActionMode = null;
        updateGameDisplay(gameState);
      }
    } catch (e) {
      alert(e.message);
      undoStack.pop();
    }
  }
  return;
```

#### src/ui/board-render.js: Show Crow Status

In the right panel or action mode info, show:
- Which player holds the crow
- If current player is considering it: "First time: -4 VP penalty" or "Free (reuse)"

### How to Test

1. Click "Crow" button
2. Prompt: "Choose bonus: OK for Recruit 2, Cancel for Gain 3 Coins"
3. Choose Coins
   - Player's score drops by 4 VP (penalty)
   - Coins increase by 3
   - Right panel shows "Crow Held By: [Player Name]"
4. Turn ends
5. Next player can click Crow button
   - Take from previous holder (pays 4 VP themselves)
   - Or same player clicks again: no penalty, just bonus again

✅ **Passes if:** Penalty applied first time, bonus given, crow transfers between players.

---

## Action 8: Lucky Fish

**Engine:** `spendLuckyFish(state, extraMainAction)`  
**Files to Modify:** `src/ui/main.js`, `src/ui/board-render.js`

### What the Engine Does

```js
spendLuckyFish(gameState, extraMainAction)  // 'bridge' | 'pagoda' | 'festival'
```

- **Requires:** Player has ≥ 1 fish; available slot on Lucky Fish track; player can afford the coin cost
- **Action:** Deducts coins (3/5/7 depending on slot) and 1 fish, fills a slot on the track
- **Sets:** `turnState.sideActionDone = true` (but does NOT perform the extra action — delegated to UI)

### What Needs to Change

#### src/ui/board-render.js: Show Lucky Fish Track

In the right panel:

```js
html += '<h3 style="margin-top: 20px;">Lucky Fish Track</h3>';
const costs = [3, 5, 7];
for (let i = 0; i < 3; i++) {
  const filled = gameState.luckyFishTrack[i] !== null;
  const filledBy = filled ? gameState.players[gameState.luckyFishTrack[i]].name : '';
  html += `
    <div class="ff-fish-slot">
      Slot ${i + 1}: ${costs[i]} coins ${filled ? `(${filledBy})` : '(empty)'}
    </div>
  `;
}
```

#### src/ui/main.js: Fish Choice Flow

This is complex because it's a **side action that triggers a second main action**.

```js
case 'fish':
  if (!currentActionMode) {
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    
    // Find available slot
    let slotIndex = -1;
    for (let i = 0; i < gameState.luckyFishTrack.length; i++) {
      if (gameState.luckyFishTrack[i] === null) {
        slotIndex = i;
        break;
      }
    }
    
    if (slotIndex === -1) {
      alert('No Lucky Fish slots available');
      return;
    }
    
    const costs = [3, 5, 7];
    const cost = costs[slotIndex];
    
    if (currentPlayer.coins < cost) {
      alert(`Not enough coins. Need ${cost}, have ${currentPlayer.coins}.`);
      return;
    }
    
    if (currentPlayer.fish === 0) {
      alert('No fish remaining');
      return;
    }
    
    // Prompt: which extra action?
    currentActionMode = 'fish';
    const message = `Lucky Fish (${cost} coins). Choose extra action:`;
    setActionModeInfo('fish', message);
    
    // Render choice buttons in actionModeInfo or a modal
    // Buttons: "Bridge", "Pagoda", "Festival"
    // On choice: call spendLuckyFish, then enter that action's mode
    
    updateGameDisplay(gameState);
    return;
  } else if (action.type === 'fishChoice') {
    // action.choice = 'bridge' | 'pagoda' | 'festival'
    const chosenAction = action.choice;
    
    pushUndoSnapshot();
    
    try {
      spendLuckyFish(gameState, chosenAction);
      // Now enter the chosen action's mode
      // Set a flag so it knows it's a bonus action
      actionModeData.isLuckyFishExtra = true;
      currentActionMode = chosenAction;
      
      switch (chosenAction) {
        case 'bridge':
          actionModeData.phase = null;  // Reset for bridge two-step
          setActionModeInfo('bridge', 'Lucky Fish Bonus: Build a Bridge. Select source island.');
          break;
        case 'pagoda':
          setActionModeInfo('pagoda', 'Lucky Fish Bonus: Build a Pagoda. Click an island.');
          break;
        case 'festival':
          setActionModeInfo('festival', 'Lucky Fish Bonus: Hold a Festival. Click an island.');
          break;
      }
      
      updateGameDisplay(gameState);
    } catch (e) {
      alert(e.message);
      undoStack.pop();
    }
  }
  return;
```

#### src/ui/board-render.js: Fish Action Buttons

In the actionModeInfo when `getActionModeInfo() === 'fish'`:

```js
const modeInfo = document.getElementById('actionModeInfo');
if (actionMode === 'fish') {
  modeInfo.innerHTML = `
    Lucky Fish (cost: ${costs[nextSlotIndex]} coins).
    <button onclick="...">Bridge</button>
    <button onclick="...">Pagoda</button>
    <button onclick="...">Festival</button>
  `;
}
```

When a button is clicked, dispatch `{ type: 'fishChoice', choice: 'bridge' }` etc. to `onPlayerAction`.

#### Action Menu Legality

Disable Fish button if:
- No fish remaining
- All 3 Lucky Fish track slots filled
- Player can't afford the cheapest open slot

### How to Test

1. Ensure player has ≥ 3 coins and 1 fish
2. Click "Lucky Fish" button
3. Cost shown (3 coins for first slot)
4. Choice prompt: "Bridge", "Pagoda", or "Festival"
5. Choose "Pagoda"
   - Fish count decrements to 2
   - Coin count decreases by 3
   - Pagoda mode activates ("Lucky Fish Bonus: Build Pagoda")
   - Click an island
   - Pagoda floor added (bonus action complete)
6. Right panel shows Lucky Fish track with Player's name in Slot 1
7. Turn can end (both mainActionDone and sideActionDone are true)

✅ **Passes if:** Coins/fish deducted, extra action performed, track slot filled.

---

## Shared Infrastructure: Recruit Workers Mode

Used by: Crow (2 workers), Private Goal (1 worker), Public Goal reward "recruit2" (2 workers).

### Implementation in src/ui/main.js

```js
let recruitMode = null;  // { count, placed, callback }

function startRecruitMode(count, callback) {
  recruitMode = { count, placed: 0, callback };
  currentActionMode = 'recruit';
  setActionModeInfo('recruit', `Place ${count} worker(s). Click islands you occupy.`);
  updateGameDisplay(gameState);
}

// In onPlayerAction, when recruitMode is active:
if (recruitMode && action.type === 'selectIsland') {
  const island = gameState.islands[action.islandId];
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  
  // Check: player has worker on island, supply not empty, island not at cap
  if ((island.workers[currentPlayer.id] || 0) === 0) {
    alert('You must have a worker on this island to place more');
    return;
  }
  
  if (currentPlayer.workersInPersonalSupply === 0) {
    alert('No workers in supply');
    return;
  }
  
  const islandSize = gameState.islands[action.islandId].tile.size;
  const workerCap = ISLAND_SIZES[islandSize].workerCap;
  const current = gameState.islands[action.islandId].workers[currentPlayer.id] || 0;
  if (current >= workerCap) {
    alert(`Island at worker cap (${workerCap})`);
    return;
  }
  
  // Place worker
  gameState.islands[action.islandId].workers[currentPlayer.id] = (current || 0) + 1;
  currentPlayer.workersInPersonalSupply--;
  recruitMode.placed++;
  
  if (recruitMode.placed >= recruitMode.count) {
    // Done
    recruitMode.callback?.();
    recruitMode = null;
    currentActionMode = null;
    setActionModeInfo(null);
  } else {
    setActionModeInfo('recruit', `Place ${recruitMode.count - recruitMode.placed} more worker(s).`);
  }
  
  updateGameDisplay(gameState);
}
```

---

## Shared Infrastructure: Action Menu Legality

Update `renderActionMenu` in src/ui/board-render.js to compute and apply `isAvailable` per action:

```js
function renderActionMenu(gameState, container, onPlayerAction) {
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  
  // Compute availability for each action
  const available = {
    bridge: currentPlayer.turnState.mainActionDone === false && 
            currentPlayer.bridgeTokensRemaining > 0 &&
            /* has worker on board */ true,
    pagoda: currentPlayer.turnState.mainActionDone === false && 
            /* can build pagoda */ checkCanBuildPagoda(gameState, currentPlayer),
    move3: currentPlayer.turnState.mainActionDone === false && 
           /* has workers to move */ checkHasWorkers(gameState, currentPlayer),
    festival: currentPlayer.turnState.mainActionDone === false && 
              /* can hold festival */ checkCanHoldFestival(gameState, currentPlayer),
    publicGoal: currentPlayer.turnState.sideActionDone === false && 
                /* public goals available */ checkPublicGoalsAvailable(gameState),
    privateGoal: currentPlayer.turnState.sideActionDone === false && 
                 currentPlayer.privateGoals.length > 0,
    crow: currentPlayer.turnState.sideActionDone === false,  // Always available
    fish: currentPlayer.turnState.sideActionDone === false && 
          currentPlayer.fish > 0 &&
          /* slot available */ checkLuckyFishSlotAvailable(gameState),
  };
  
  // Render buttons with disabled state
  // ... apply isAvailable[action.id] to each button ...
}

function checkCanBuildPagoda(gameState, player) {
  // ... iterate islands, check legality ...
}

function checkCanHoldFestival(gameState, player) {
  // ... iterate islands, check majority ...
}

// etc.
```

---

## Testing Checklist

After implementing each action, verify:

- [ ] **Build a Bridge:** Line appears, token count decreases
- [ ] **Build a Pagoda:** Floor badge increments, coins awarded
- [ ] **Move 3:** Worker moves, tolls paid to opponents
- [ ] **Hold a Festival:** All scores update, Sorin decrements, fish refilled
- [ ] **Complete Public Goal:** VP awarded, card count decreases, reward applied
- [ ] **Complete Private Goal:** VP awarded, choice prompted, reward applied
- [ ] **Crow:** -4 VP penalty first time, bonus given, holder shown
- [ ] **Lucky Fish:** Coins/fish deducted, extra action performed, track slot filled

### Full Game Test

After all actions work:
- [ ] Play a full 2-player game from setup to end
- [ ] Verify each player can take all actions
- [ ] Verify end-game triggers (Sorin exhausted)
- [ ] Verify final scoring (longest chain bonus, crow penalty, coin tiebreaker)
- [ ] Verify undo works (no Set/JSON issues with crowPenaltyPaid)

---

## Debugging Tips

**Action mode isn't triggering:**
- Check `currentActionMode` in main.js is being set
- Check `setActionModeInfo()` is showing the banner
- Check `updateGameDisplay()` is being called

**Islands not highlighting:**
- Check `getActionModeInfo()` returns the mode name
- Check CSS class `.ff-island-overlay--selectable` is applied
- Check click handlers attached with correct `onPlayerAction` callback

**Worker movement not working:**
- Verify `validateWorkerPath` can find the bridge path
- Verify tolls are being deducted from current player and added to bridge owner
- Check worker count badge updates reflect the move

**Undo broken:**
- Check `crowPenaltyPaid` is an array, not a Set
- Check other game state is JSON-serializable (no functions, circular refs)
- Test by making a move, clicking Undo, verifying board reverts

---

## Next Steps After Implementation

Once all 8 actions work:

1. **Goal Condition Checking:** Implement actual condition logic in `PUBLIC_GOALS` and `PRIVATE_GOALS` (currently placeholders)
2. **Bridge Crossing Detection:** Implement `wouldBridgeCross()` to prevent crossing lines
3. **AI Bot Updates:** Update randomBot and heuristicBot to use new action modes
4. **Performance:** Profile and optimize for large board states (18 islands, multiple bridges)
5. **Playtesting:** Run full games, iterate on game balance
