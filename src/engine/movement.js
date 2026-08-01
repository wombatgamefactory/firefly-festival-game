/**
 * Worker movement (R3, §5.3) and the island worker cap.
 *
 * This lives in the engine rather than in main.js because THREE places need the
 * same answer and must never disagree: the Move 3 mode itself, the Move 3
 * button's availability check, and the engine's own list of available actions
 * for the bots. When the reachability rule lived only in the UI's Move 3 mode,
 * the button offered a Move 3 on turn one — with no bridges anywhere on the
 * board, so not one worker could go anywhere.
 */

import { ISLAND_SIZES } from './rules.js';

// ---------------------------------------------------------------------------
// Island worker cap
// ---------------------------------------------------------------------------

/**
 * Worker cap for an island. The cap counts ALL players' workers, not just the
 * current player's (plan §3 Q3 — a "full island" is shared capacity). Starter
 * islands carry `tile.size === null` and are uncapped; returns null for those.
 */
export function getIslandWorkerCap(gameState, islandId) {
  const island = gameState.islands[islandId];
  const size = island && island.tile ? island.tile.size : null;
  const sizeInfo = size ? ISLAND_SIZES[size] : null;
  return sizeInfo && typeof sizeInfo.workerCap === 'number' ? sizeInfo.workerCap : null;
}

/** Total workers standing on an island, across every player. */
export function countAllWorkersOnIsland(island) {
  let total = 0;
  for (const playerId in island.workers) {
    total += island.workers[playerId] || 0;
  }
  return total;
}

/**
 * Is there room for ONE more worker on this island?
 *
 * `pendingArrivals` is the net change already promised to this island but not
 * yet written to gameState — the post-bridge movement dialog previews its
 * movements instead of applying them, so without this the cap is measured
 * against a board that is already out of date and the dialog waves through
 * workers that fill the island twice over. It may be negative (workers leaving).
 *
 * Uncapped (starter) islands always have room.
 */
export function islandHasRoomForWorker(gameState, islandId, pendingArrivals = 0) {
  const cap = getIslandWorkerCap(gameState, islandId);
  if (cap === null) return true;

  const island = gameState.islands[islandId];
  if (!island) return false;

  return countAllWorkersOnIsland(island) + pendingArrivals + 1 <= cap;
}

// ---------------------------------------------------------------------------
// Bridge ownership
// ---------------------------------------------------------------------------

/**
 * Does `playerId` own at least one bridge on this connection?
 *
 * B10 lets up to 3 bridges share a connection, and §5.3 says a mover uses their
 * OWN bridge where they have one — so the question is never "who owns the
 * bridge here", it is "do I have one here". Getting this wrong on a doubled
 * connection would quote a toll the engine does not charge.
 */
export function playerOwnsBridgeOn(gameState, connectionId, playerId) {
  return gameState.bridges.some(b => b.connectionId === connectionId && b.ownerId === playerId);
}

/** The first bridge on a connection NOT owned by `playerId`, or null. */
export function findOpponentBridgeOn(gameState, connectionId, playerId) {
  return gameState.bridges.find(b => b.connectionId === connectionId && b.ownerId !== playerId)
    || null;
}

/**
 * Adjacency over the mover's OWN bridges only: islandId -> [neighbourId, ...].
 * This is the graph a single free movement travels through.
 */
export function ownBridgeAdjacency(gameState, playerId) {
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

// ---------------------------------------------------------------------------
// One movement
// ---------------------------------------------------------------------------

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
export function findMovementDestinations(gameState, playerId, sourceIslandId) {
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

// ---------------------------------------------------------------------------
// Is a Move 3 worth taking at all?
// ---------------------------------------------------------------------------

/**
 * Why `playerId` cannot move a single worker right now, or null if they can.
 *
 * Move 3 is the one main action whose whole cost is the turn: taking it with no
 * legal movement burns the player's main action for nothing. At the start of the
 * game that is exactly the position — every worker is on a start island and
 * there is not one bridge on the board — so the action must be dead until a
 * movement genuinely exists.
 *
 * "Possible" means the same three tests the Move 3 mode applies to a
 * destination: reachable in ONE movement, not full, and the toll affordable.
 * Testing anything less would re-open the button on a board where every
 * crossing is blocked.
 */
export function getMove3BlockReason(gameState, playerId) {
  const player = gameState.players[playerId];
  const sources = Object.keys(gameState.islands)
    .filter(id => (gameState.islands[id].workers[playerId] || 0) > 0);

  if (sources.length === 0) return 'You have no workers on the board';

  // Kept apart so the message names the real obstacle: "nothing is built yet"
  // and "everywhere you can reach is full" are different problems to the player.
  let sawFull = false;
  let sawUnaffordable = false;

  for (const sourceIslandId of sources) {
    const candidates = findMovementDestinations(gameState, playerId, sourceIslandId);

    for (const id in candidates) {
      const { cost } = candidates[id];

      const cap = getIslandWorkerCap(gameState, id);
      if (cap !== null && countAllWorkersOnIsland(gameState.islands[id]) + 1 > cap) {
        sawFull = true;
        continue;
      }
      if (cost > player.coins) {
        sawUnaffordable = true;
        continue;
      }

      return null;   // one legal movement is all it takes
    }
  }

  if (sawUnaffordable) {
    return 'No worker can move - the only crossings open to you are rival bridges, '
      + 'and you cannot afford the toll';
  }
  if (sawFull) {
    return 'No worker can move - every island your workers can reach is full';
  }
  return 'No worker can move - none of your workers stands at a bridge they can cross';
}
