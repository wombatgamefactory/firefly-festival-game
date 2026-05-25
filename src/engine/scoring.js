/**
 * End-game scoring calculations for Firefly Festival
 */

import { LONGEST_CHAIN_BONUS } from './rules.js';

/**
 * Calculate longest chain for a player
 * Returns the length of their longest bridge chain
 */
export function getLongestChain(gameState, playerId) {
  const playerBridges = gameState.bridges.filter(b => b.ownerId === playerId);

  if (playerBridges.length === 0) {
    return 0;
  }

  // Build adjacency list from player's bridges
  const adj = {};
  for (const bridge of playerBridges) {
    const [from, to] = bridge.connectionId.split('-');
    if (!adj[from]) adj[from] = [];
    if (!adj[to]) adj[to] = [];
    adj[from].push(to);
    adj[to].push(from);
  }

  // DFS from each island to find longest path
  let maxLength = 0;

  function dfs(island, visited) {
    let maxFromHere = 1;
    for (const neighbor of (adj[island] || [])) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        maxFromHere = Math.max(maxFromHere, 1 + dfs(neighbor, visited));
        visited.delete(neighbor);
      }
    }
    return maxFromHere;
  }

  for (const startIsland of Object.keys(adj)) {
    const visited = new Set([startIsland]);
    maxLength = Math.max(maxLength, dfs(startIsland, visited));
  }

  return maxLength;
}

/**
 * Calculate VP bonus for a given chain length
 */
export function getChainBonus(gameState, chainLength) {
  const bonusTable = gameState.board.chainBonusTable;
  for (const [minLength, vp] of bonusTable) {
    if (chainLength >= minLength) {
      return vp;
    }
  }
  return 0;
}

/**
 * Calculate final scores including longest chain bonuses
 */
export function applyEndGameBonuses(gameState) {
  // Calculate longest chains for all players
  const chains = gameState.players.map(p => ({
    playerId: p.id,
    length: getLongestChain(gameState, p.id),
  }));

  // Apply bonus for each player's longest chain
  for (const { playerId, length } of chains) {
    const bonus = getChainBonus(gameState, length);
    gameState.players[playerId].score += bonus;
  }

  // Find overall longest chain(s) and award +15 bonus
  const maxLength = Math.max(...chains.map(c => c.length), 0);
  if (maxLength > 0) {
    for (const { playerId, length } of chains) {
      if (length === maxLength) {
        gameState.players[playerId].score += LONGEST_CHAIN_BONUS;
      }
    }
  }
}
