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
  planExtraMainActions,
} from './heuristicBot.js';
import { LUCKY_FISH_COSTS } from '../engine/rules.js';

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

    // BAL-29: Prosperity (§5.5) carries no parameters at all — the engine takes
    // the fish and adds the coins itself. It is a SIDE action, so it retires the
    // same slot as a goal claim and happens at most once a turn.
    case 'prosperity':
      return { ...action };

    case 'luckyFish':
    case 'spendLuckyFish': {
      // R1: priced off this player's own fishPlaced (3/5/7), not a board track.
      // B8: Move 3 is a legal target alongside Bridge / Pagoda / Festival.
      //
      // The fish and the action it pays for are applied together, so the action
      // has to be chosen and fleshed out here - a fish with nothing attached
      // leaves the entitlement standing (see the `luckyFish` case in
      // executeAction()). The pick is uniform over the candidates that are still
      // legal once the fish's own coins are gone, which is the random bot's whole
      // brief; the heuristic bot takes the best of the same list.
      const player = gameState.players[playerId];
      const cost = LUCKY_FISH_COSTS[player.fishPlaced || 0];
      if (cost === undefined || player.coins < cost || (player.fish || 0) <= 0) return null;

      const options = planExtraMainActions(gameState, playerId, cost);
      if (options.length === 0) return null;

      const extra = options[Math.floor(Math.random() * options.length)];
      return { ...action, extraMainAction: extra.type, extraAction: extra.action };
    }

    default:
      return action;
  }
}
