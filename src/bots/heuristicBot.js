/**
 * Heuristic bot - evaluates actions based on strategic scoring
 */

import { getValidActions } from '../engine/game.js';

export async function decideAction(gameState, playerId) {
  const validActions = getValidActions(gameState, playerId);

  if (!validActions || validActions.length === 0) {
    return { endTurn: true };
  }

  // Score each action and pick the best one
  let bestAction = validActions[0];
  let bestScore = scoreAction(gameState, validActions[0], playerId);

  for (let i = 1; i < validActions.length; i++) {
    const action = validActions[i];
    const score = scoreAction(gameState, action, playerId);

    if (score > bestScore) {
      bestScore = score;
      bestAction = action;
    }
  }

  return bestAction;
}

function scoreAction(gameState, action, playerId) {
  let score = 0;

  // Festival action: high value if we have majority and good VP potential
  if (action.type === 'festival') {
    const island = gameState.islands[action.islandId];

    // Base VP from workers and tile
    const workerVP = countWorkerVP(island, playerId);
    score += workerVP * 2;

    // Firefly bonus (workers on connected islands)
    const fireflyBonus = estimateFireflyBonus(gameState, action.islandId, playerId);
    score += fireflyBonus;

    // Penalty if we don't have majority
    if (!hasIslandMajority(gameState, action.islandId, playerId)) {
      score -= 10;
    }
  }

  // Bridge action: expand network, block opponents
  if (action.type === 'bridge') {
    const connectionId = action.connectionId;

    // Network expansion value
    score += 5;

    // Bonus if this blocks an opponent
    const parts = connectionId.split('-');
    for (const player of gameState.players) {
      if (player.id !== playerId) {
        const wouldBlock = wouldBlockOpponent(gameState, connectionId, player.id);
        if (wouldBlock) {
          score += 3;
        }
      }
    }
  }

  // Pagoda action: build on high VP island, especially if we have workers
  if (action.type === 'pagoda') {
    const island = gameState.islands[action.islandId];

    // Bonus for building on higher VP islands
    if (island.tile) {
      score += island.tile.vp * 2;
    }

    // Extra bonus if we have workers on this island
    const ourWorkers = island.workers[playerId] || 0;
    if (ourWorkers > 0) {
      score += 4;
    }
  }

  // Goal completion: generally good, especially for coins/workers
  if (action.type === 'completePublicGoal') {
    score += 6;
  }

  if (action.type === 'completePrivateGoal') {
    score += 4;
  }

  // Endgame action
  if (action.endTurn) {
    score = 1; // Base score, other actions are better
  }

  // Add small randomness to prevent predictable play
  score += Math.random() * 0.5;

  return score;
}

function countWorkerVP(island, playerId) {
  const tileVP = island.tile?.vp || 0;
  const workerCount = island.workers?.[playerId] || 0;
  return (tileVP * workerCount);
}

function estimateFireflyBonus(gameState, islandId, playerId) {
  // Firefly bonus = 2 VP per worker on directly connected islands
  const island = gameState.islands[islandId];
  let bonus = 0;

  for (const bridge of gameState.bridges) {
    if ((bridge.connectionId.startsWith(islandId + '-') ||
         bridge.connectionId.endsWith('-' + islandId)) &&
        bridge.ownerId === playerId) {

      // Get the other island
      const parts = bridge.connectionId.split('-');
      const otherId = parts[0] === islandId ? parts[1] : parts[0];
      const otherIsland = gameState.islands[otherId];

      if (otherIsland) {
        const workerCount = otherIsland.workers?.[playerId] || 0;
        bonus += workerCount * 2;
      }
    }
  }

  return bonus;
}

function hasIslandMajority(gameState, islandId, playerId) {
  const island = gameState.islands[islandId];
  const ourWorkers = island.workers?.[playerId] || 0;

  for (const id in island.workers) {
    const otherId = parseInt(id);
    if (otherId !== playerId) {
      const theirWorkers = island.workers[otherId] || 0;
      if (theirWorkers > ourWorkers) {
        return false;
      }
    }
  }

  return ourWorkers > 0;
}

function wouldBlockOpponent(gameState, connectionId, opponentId) {
  // Check if opponent has pieces on either end of this connection
  // that would benefit from this bridge
  const parts = connectionId.split('-');
  const island1 = gameState.islands[parts[0]];
  const island2 = gameState.islands[parts[1]];

  const hasWorkers1 = (island1?.workers?.[opponentId] || 0) > 0;
  const hasWorkers2 = (island2?.workers?.[opponentId] || 0) > 0;

  return hasWorkers1 || hasWorkers2;
}

export function getHeuristicAction(gameState, playerId) {
  return decideAction(gameState, playerId);
}
