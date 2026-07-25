/**
 * Random bot - baseline AI that selects uniformly from legal actions
 *
 * "Legal" has to mean legal to the engine, not just whatever getValidActions()
 * happens to list: that function ignores the turn state and reports move3 with
 * no path at all. The three helpers imported below apply those corrections.
 * They live in heuristicBot.js only because there is nowhere shared to put them
 * without adding a module - move them to a bot utility file when one exists.
 */

import { getValidActions } from '../engine/game.js';
import { filterByTurnState, planWorkerMoves } from './heuristicBot.js';

export async function decideAction(gameState, playerId) {
  const candidates = filterByTurnState(gameState, getValidActions(gameState, playerId));

  // Shuffle-free uniform pick with rejection: try candidates in random order and
  // take the first the bot can actually flesh out into a legal action.
  const remaining = [...candidates];

  while (remaining.length > 0) {
    const index = Math.floor(Math.random() * remaining.length);
    const [action] = remaining.splice(index, 1);
    const playable = flesh(gameState, action, playerId);
    if (playable) return playable;
  }

  return { endTurn: true };
}

export function getRandomAction(gameState, playerId) {
  return decideAction(gameState, playerId);
}

/**
 * Fill in what getValidActions() left off, or reject the action if the engine
 * would refuse it. Returns the action to play, or null.
 */
function flesh(gameState, action, playerId) {
  if (action.type === 'move3') {
    const plan = planWorkerMoves(gameState, playerId);
    if (!plan) return null;
    return { ...action, movements: plan.movements };
  }

  if (action.type === 'completePrivateGoal') {
    return { ...action, reward: Math.random() < 0.5 ? 'coins' : 'worker' };
  }

  return action;
}
