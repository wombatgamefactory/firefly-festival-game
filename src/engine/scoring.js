/**
 * End-game scoring calculations for Firefly Festival
 */

import { emit, EV } from './statsCollector.js';

function getConnection(gameState, connectionId) {
  const connections = (gameState.board && gameState.board.connections) || [];
  return connections.find(c => c.id === connectionId) || null;
}

/**
 * Calculate a player's largest island group.
 * Returns the number of islands in the biggest set of islands joined together by
 * that player's own bridges.
 *
 * BAL-15: this used to be the longest SIMPLE PATH — a route through the network
 * that could not visit an island twice, so a branch off the route was worth
 * nothing. It is now the size of the largest CONNECTED COMPONENT: no route
 * tracing, no "may not pass through the same island twice", just count the
 * islands hanging together in one group. Every island your bridges reach counts,
 * however the network branches. See the Dev Handoff §9.9, which flagged the two
 * readings; this is the ruling in favour of the group.
 *
 * A player's bridge graph is tiny (12/18 nodes), so a plain flood fill from each
 * unvisited island is all this needs.
 */
export function getIslandGroupSize(gameState, playerId) {
  const playerBridges = (gameState.bridges || []).filter(b => String(b.ownerId) === String(playerId));

  if (playerBridges.length === 0) {
    return 0;
  }

  // Build the adjacency list from the board's connection table rather than by
  // splitting the connection id on '-', which is not safe for island ids that
  // contain a '-' themselves.
  //
  // Parallel bridges (the engine allows several bridges on the same connection)
  // collapse to a single edge here — a second bridge between the same pair joins
  // nothing new, so it cannot grow the group.
  const adj = {};
  for (const bridge of playerBridges) {
    const conn = getConnection(gameState, bridge.connectionId);
    if (!conn || conn.from === conn.to) continue;
    if (!adj[conn.from]) adj[conn.from] = new Set();
    if (!adj[conn.to]) adj[conn.to] = new Set();
    adj[conn.from].add(conn.to);
    adj[conn.to].add(conn.from);
  }

  let largest = 0;
  const seen = new Set();

  for (const startIsland of Object.keys(adj)) {
    if (seen.has(startIsland)) continue;

    // Flood fill this component, iteratively — no recursion depth to worry about.
    let size = 0;
    const stack = [startIsland];
    seen.add(startIsland);
    while (stack.length) {
      const island = stack.pop();
      size++;
      for (const neighbor of adj[island]) {
        if (seen.has(neighbor)) continue;
        seen.add(neighbor);
        stack.push(neighbor);
      }
    }

    largest = Math.max(largest, size);
  }

  return largest;
}

/**
 * BAL-15 renamed the measurement, not the reward table. Kept as an alias so any
 * scratch script or saved harness that still imports the old name keeps working.
 * @deprecated use getIslandGroupSize
 */
export const getLongestChain = getIslandGroupSize;

/**
 * Calculate VP bonus for a given group size.
 * The table is ascending, so take the highest threshold the group reaches
 * (returning the first match would score a 12-island group as a 4-island one).
 *
 * BAL-15 changed how the number reaching this function is MEASURED; the printed
 * ladder itself is unchanged, so it keeps its name.
 */
export function getChainBonus(gameState, chainLength) {
  const bonusTable = (gameState.board && gameState.board.chainBonusTable) || [];
  let bonus = 0;
  for (const [minLength, vp] of bonusTable) {
    if (chainLength >= minLength && vp > bonus) {
      bonus = vp;
    }
  }
  return bonus;
}

/**
 * Calculate final scores including the island-group bonuses
 *
 * B9: as well as adjusting the scores, this records the breakdown on
 * `player.endGame` so the end screen can show WHY a player finished where they
 * did rather than just a total:
 *   { chainLength, chainBonus }
 * Both are plain numbers (never undefined), so the object survives the undo
 * system's JSON round-trip. BAL-15 kept these field names — `chainLength` now
 * holds the largest GROUP size — so old saved games and bug reports still render.
 *
 * BAL-13: there used to be a VP penalty field, seeded at 0 here and filled in by
 * calculateFinalScores(). The side action that charged it is deleted, so this is
 * now the only function that writes `endGame`.
 *
 * BAL-30 (Dean, 8 August 2026): there used to be a `longestChainBonus` field
 * too — a flat +15 to whoever held the largest group of all, ties included. It
 * is DELETED. End-game island scoring is now entirely a function of your own
 * network: you look your own group size up in your own board's ladder and that
 * is the whole of it. Nothing here compares one player against another any more,
 * which is why this function no longer needs a first pass to find the maximum.
 */
export function applyEndGameBonuses(gameState) {
  for (const player of gameState.players) {
    // BAL-15: largest connected group of islands, not longest route through them.
    const length = getIslandGroupSize(gameState, player.id);
    const chainBonus = getChainBonus(gameState, length);

    player.score += chainBonus;
    emit(gameState, EV.VP, { playerId: player.id, amount: chainBonus, source: 'chain' });

    player.endGame = {
      chainLength: length,
      chainBonus,
    };
  }
}
