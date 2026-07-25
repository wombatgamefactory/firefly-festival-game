/**
 * End-game scoring calculations for Firefly Festival
 */

import { LONGEST_CHAIN_BONUS } from './rules.js';

function getConnection(gameState, connectionId) {
  const connections = (gameState.board && gameState.board.connections) || [];
  return connections.find(c => c.id === connectionId) || null;
}

/**
 * Calculate longest chain for a player
 * Returns the number of islands in their longest chain of own bridges.
 *
 * Rules: a chain is a sequence of islands linked by YOUR bridges; an island may
 * appear only once and a bridge may be used only once. That is the longest
 * SIMPLE PATH through the player's bridge graph, so this is an exhaustive
 * backtracking search (no greedy shortcut gives the right answer on a branching
 * network). The island graphs are small (12/18 nodes) so the cost is fine.
 */
export function getLongestChain(gameState, playerId) {
  const playerBridges = (gameState.bridges || []).filter(b => String(b.ownerId) === String(playerId));

  if (playerBridges.length === 0) {
    return 0;
  }

  // Build the adjacency list from the board's connection table rather than by
  // splitting the connection id on '-', which is not safe for island ids that
  // contain a '-' themselves.
  //
  // Parallel bridges (the engine allows several bridges on the same connection)
  // collapse to a single edge here: because an island may appear only once in a
  // chain, a second bridge between the same pair can never extend it, so the
  // "a bridge may be used only once" rule is satisfied automatically.
  const adj = {};
  for (const bridge of playerBridges) {
    const conn = getConnection(gameState, bridge.connectionId);
    if (!conn || conn.from === conn.to) continue;
    if (!adj[conn.from]) adj[conn.from] = new Set();
    if (!adj[conn.to]) adj[conn.to] = new Set();
    adj[conn.from].add(conn.to);
    adj[conn.to].add(conn.from);
  }

  let maxLength = 0;
  const visited = new Set();

  function dfs(island) {
    let maxFromHere = 1;
    for (const neighbor of adj[island]) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      maxFromHere = Math.max(maxFromHere, 1 + dfs(neighbor));
      visited.delete(neighbor);
    }
    return maxFromHere;
  }

  for (const startIsland of Object.keys(adj)) {
    visited.clear();
    visited.add(startIsland);
    maxLength = Math.max(maxLength, dfs(startIsland));
  }

  return maxLength;
}

/**
 * Calculate VP bonus for a given chain length
 * The table is ascending, so take the highest threshold the chain reaches
 * (returning the first match would score a 12-island chain as a 4-island one).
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
 * Calculate final scores including longest chain bonuses
 */
export function applyEndGameBonuses(gameState) {
  // Calculate longest chains for all players
  const chains = gameState.players.map(player => ({
    player,
    length: getLongestChain(gameState, player.id),
  }));

  // Apply bonus for each player's longest chain
  for (const { player, length } of chains) {
    player.score += getChainBonus(gameState, length);
  }

  // Find overall longest chain(s) and award +15 bonus (ties each score it)
  const maxLength = Math.max(...chains.map(c => c.length), 0);
  if (maxLength > 0) {
    for (const { player, length } of chains) {
      if (length === maxLength) {
        player.score += LONGEST_CHAIN_BONUS;
      }
    }
  }
}
