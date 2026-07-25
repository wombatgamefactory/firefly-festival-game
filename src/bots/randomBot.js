/**
 * Random bot - baseline AI that selects uniformly from legal actions
 *
 * "Legal" has to mean legal to the engine, not just whatever getValidActions()
 * happens to list: that function ignores the turn state and reports move3 with
 * no path at all. The helpers imported below apply those corrections. They live
 * in heuristicBot.js only because there is nowhere shared to put them without
 * adding a module - move them to a bot utility file when one exists.
 *
 * The random bot is the opponent in tests/smoke.mjs, so "random" must still mean
 * "never illegal": an action the engine refuses is a failed test, not a bad
 * move. Every action type that carries a precondition the bot can check is
 * checked here before it is offered.
 */

import { getValidActions } from '../engine/game.js';
import {
  filterByTurnState,
  planWorkerMoves,
  canTakeCrow,
  planLuckyFish,
} from './heuristicBot.js';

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
  switch (action.type) {
    case 'move3': {
      // R3: a movement is a run of our OWN bridges (free, any length) or a
      // single hop over ONE opponent bridge (1 coin). planWorkerMoves() only
      // ever emits those two shapes.
      const plan = planWorkerMoves(gameState, playerId);
      if (!plan) return null;
      return { ...action, movements: plan.movements };
    }

    // R11: a private goal pays its VP and nothing else — no reward to choose.
    case 'completePrivateGoal':
      return { ...action };

    case 'crow':
    case 'takeCrow':
    case 'crowGoal':
      // R2: 4+ VP to take it at all, and 4 VP charged on EVERY take. There is
      // no buyback, so a bot below the entry requirement simply cannot take it.
      if (!canTakeCrow(gameState, playerId)) return null;
      return { ...action, bonusChoice: Math.random() < 0.5 ? 'recruit2' : 'coins3' };

    case 'luckyFish':
    case 'spendLuckyFish': {
      // R1: priced off this player's own fishPlaced (3/5/7), not a board track.
      // B8: Move 3 is a legal target alongside Bridge / Pagoda / Festival.
      const plan = planLuckyFish(gameState, playerId);
      if (!plan) return null;
      return { ...action, extraMainAction: action.extraMainAction || plan.extraMainAction };
    }

    default:
      return action;
  }
}
