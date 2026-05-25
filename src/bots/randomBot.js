/**
 * Random bot - baseline AI that selects uniformly from legal actions
 */

import { getValidActions } from '../engine/game.js';

export async function decideAction(gameState, playerId) {
  const validActions = getValidActions(gameState, playerId);

  if (!validActions || validActions.length === 0) {
    return { endTurn: true };
  }

  // Pick random action
  const action = validActions[Math.floor(Math.random() * validActions.length)];
  return action;
}

export function getRandomAction(gameState, playerId) {
  return decideAction(gameState, playerId);
}
