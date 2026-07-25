/**
 * Heuristic bot - evaluates actions based on strategic scoring
 *
 * Deliberately one-ply: every legal action is scored on its own, in approximate
 * VP, and the best one is played. No search, no opponent modelling. The bar is
 * "plays sensibly and never proposes an illegal move", not "plays well".
 *
 * Several helpers below DUPLICATE logic that is private to the engine (island
 * majority, the Firefly Bonus, worker-path legality, turn structure). Each one
 * is marked with a note; they should all be deleted in favour of exported engine
 * helpers as soon as those exist. Two copies of a rule is two rules.
 */

import { getValidActions, getBridgeCells } from '../engine/game.js';
import { getChainBonus, getLongestChain } from '../engine/scoring.js';
import { describeProgress } from '../engine/goal-conditions.js';
import { FESTIVAL, ISLAND_SIZES } from '../engine/rules.js';

// ---------------------------------------------------------------------------
// Tuning constants. All scores are in "roughly VP", so they can be compared.
// ---------------------------------------------------------------------------

/** Coins are worth no VP at the end of the game - only what they buy. */
const COIN_VP = 0.5;
/** A piece on an island only pays out if a festival is ever held there. */
const FESTIVAL_ODDS = 0.7;
/** VP handed to an opponent hurts, but less than VP gained helps. */
const OPPONENT_VP_WEIGHT = 0.6;
/** A festival spends a Sorin (the game clock) and caps that island's pagoda. */
const FESTIVAL_OVERHEAD = 4;
/**
 * Belt-and-braces only. This used to guard a real engine gap: holdFestival()
 * did not check pagoda.sorinCapped, so one island could host a festival every
 * turn, and left to itself the bot farmed a single big island - games ended in
 * 14 turns on 350 VP.
 *
 * Dean ruled on 25 July 2026 that an island hosts exactly one festival, and the
 * engine now enforces it in both holdFestival() and getValidActions(), so a
 * capped island should never reach the scorer at all. The penalty is kept as a
 * fallback in case the two ever disagree again - same reasoning as the majority
 * check below.
 */
const REPEAT_FESTIVAL_PENALTY = 30;
/** Play nothing rather than something actively harmful. */
const END_TURN_THRESHOLD = -1;

/** Approximate VP value of each public-goal reward tile. */
const REWARD_TILE_VP = {
  coins3: 3 * COIN_VP,
  pagoda1: 3,
  recruit2: 2,
  move3: 1,
};

// One Main Action and one optional Side Action per turn.
const MAIN_ACTION_TYPES = ['bridge', 'pagoda', 'festival', 'move3'];
const SIDE_ACTION_TYPES = [
  'completePublicGoal',
  'completePrivateGoal',
  'crow',
  'takeCrow',
  'crowGoal',
  'luckyFish',
  'spendLuckyFish',
];

// ---------------------------------------------------------------------------
// Decision
// ---------------------------------------------------------------------------

export async function decideAction(gameState, playerId) {
  const actions = filterByTurnState(gameState, getValidActions(gameState, playerId));

  if (actions.length === 0) {
    return { endTurn: true };
  }

  let bestAction = null;
  let bestScore = -Infinity;

  for (const action of actions) {
    const scored = scoreAction(gameState, action, playerId);
    // null = the bot cannot flesh the action out legally (no affordable bridge
    // route, no legal worker move); proposing it would just throw.
    if (!scored) continue;

    if (scored.score > bestScore) {
      bestScore = scored.score;
      bestAction = scored.action;
    }
  }

  if (!bestAction || bestScore <= END_TURN_THRESHOLD) {
    return { endTurn: true };
  }

  return bestAction;
}

export function getHeuristicAction(gameState, playerId) {
  return decideAction(gameState, playerId);
}

/**
 * DUPLICATES ENGINE RULE (turn structure).
 * getValidActions() does not look at gameState.turnState, so it will happily
 * offer a second Main Action in the same turn; the engine then throws and
 * main.js swallows it. Filter here until getValidActions() does it itself.
 *
 * Exported so randomBot can use the same gate - there is nowhere shared to put
 * it without adding a file the engine does not know about.
 */
export function filterByTurnState(gameState, actions) {
  const turnState = gameState.turnState || {};

  return (actions || []).filter(action => {
    if (!action || action.endTurn || action.type === 'endTurn') return false;
    if (turnState.mainActionDone && MAIN_ACTION_TYPES.includes(action.type)) return false;
    if (turnState.sideActionDone && SIDE_ACTION_TYPES.includes(action.type)) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/**
 * Score one action. Returns { score, action } - `action` may carry extra fields
 * the engine needs but getValidActions() left off (a move3 path, for instance).
 * Returns null if the action cannot be played legally.
 */
function scoreAction(gameState, action, playerId) {
  let result = null;

  switch (action.type) {
    case 'festival':
      result = { score: scoreFestival(gameState, action.islandId, playerId), action };
      break;
    case 'bridge':
      result = scoreBridge(gameState, action, playerId);
      break;
    case 'pagoda':
      result = { score: scorePagoda(gameState, action.islandId, playerId), action };
      break;
    case 'move3':
      result = scoreMove3(gameState, action, playerId);
      break;
    case 'completePublicGoal':
      result = { score: scorePublicGoal(gameState, action.stackIndex), action };
      break;
    case 'completePrivateGoal':
      result = scorePrivateGoal(gameState, action, playerId);
      break;
    default:
      return null;
  }

  if (!result) return null;

  // Small jitter so equal-scoring actions do not always resolve the same way.
  return { score: result.score + Math.random() * 0.5, action: result.action };
}

/**
 * Hold a Festival.
 * Everyone scores their own pieces on the island at the island's rate, so a
 * festival can be a gift to an opponent. The caller alone gets the Firefly
 * Bonus - 2 VP per worker of ANY owner on every island one bridge away - which
 * is usually the larger half of the deal and is what the old scoring missed.
 */
function scoreFestival(gameState, islandId, playerId) {
  const vp = islandVP(gameState, islandId);
  const pieces = countIslandPieces(gameState, islandId);

  let mine = 0;
  let theirs = 0;
  for (const id in pieces) {
    if (Number(id) === playerId) mine += pieces[id];
    else theirs += pieces[id];
  }

  let score = mine * vp;
  score += estimateFireflyBonus(gameState, islandId);
  score -= theirs * vp * OPPONENT_VP_WEIGHT;
  score -= FESTIVAL_OVERHEAD;

  if (gameState.islands[islandId].pagoda.sorinCapped && hasUncappedFestivalTarget(gameState, playerId)) {
    score -= REPEAT_FESTIVAL_PENALTY;
  }

  // Should be unreachable - getValidActions() already applies the majority rule
  // - but if the two ever disagree again, make sure the bot loses the argument.
  const majority = getIslandMajority(gameState, islandId);
  if (!majority.leaders.includes(playerId)) {
    score -= 100;
  }

  return score;
}

/**
 * Could this player hold a festival somewhere that has not been used already?
 * Mirrors the festival legality test in getValidActions(): a worker present, not
 * a starter island, and at least tied on pieces.
 */
function hasUncappedFestivalTarget(gameState, playerId) {
  for (const islandId in gameState.islands) {
    const islandState = gameState.islands[islandId];
    if (islandState.isStarter || islandState.pagoda.sorinCapped) continue;
    if ((islandState.workers[playerId] || 0) === 0) continue;
    if (getIslandMajority(gameState, islandId).leaders.includes(playerId)) return true;
  }
  return false;
}

/**
 * Build a Bridge.
 * The immediate board presence is the small part. The big part is the end-game
 * chain bonus: up to 40 VP off the board's table, plus 15 VP for the longest
 * chain overall. A bridge that lengthens our chain is worth far more than one
 * that does not, so that delta is scored directly.
 */
function scoreBridge(gameState, action, playerId) {
  const connection = getConnection(gameState, action.connectionId);
  if (!connection) return null;

  const player = gameState.players[playerId];

  // A bridge costs 1 coin AND 1 bridge token per water cell it spans, so a long
  // span is expensive. getValidActions() attaches the exact cells and has
  // already dropped unaffordable and unroutable connections; recompute only if
  // the action arrived from somewhere else.
  const cells = action.cells || getBridgeCells(gameState, connection.id);
  if (!cells) return null;

  const span = cells.length;
  if (span > player.coins || span > player.bridgeTokensRemaining) {
    return null;
  }

  const { from, to } = connection;

  // Deferred value: what the chain bonus table pays before and after.
  const probe = {
    ...gameState,
    bridges: [...gameState.bridges, { id: 'probe', connectionId: connection.id, ownerId: playerId, cells: [] }],
  };
  const chainBefore = getLongestChain(gameState, playerId);
  const chainAfter = getLongestChain(probe, playerId);

  let score = getChainBonus(gameState, chainAfter) - getChainBonus(gameState, chainBefore);

  if (chainAfter > chainBefore) {
    const rivalBest = gameState.players
      .filter(p => p.id !== playerId)
      .reduce((max, p) => Math.max(max, getLongestChain(gameState, p.id)), 0);
    // Progress towards the +15 VP for the longest chain overall.
    score += chainAfter > rivalBest ? 3 : 1;
  }

  // The bridge is a piece on BOTH islands: it counts towards majority at either
  // end and scores the island's rate at any festival held there.
  score += (islandVP(gameState, from) + islandVP(gameState, to)) * FESTIVAL_ODDS;

  // Firefly reach: every worker on the far island becomes 2 VP to us at a
  // festival on the near one, and the other way round.
  score += (totalWorkers(gameState, from) + totalWorkers(gameState, to)) * 0.3;

  // Hubs goals count bridges radiating from a single island.
  score += goalPressure(gameState, playerId, 'bridgesFromIsland');

  score -= span * COIN_VP;

  // Denial: an opponent standing at either end wanted this connection too.
  for (const opponent of gameState.players) {
    if (opponent.id !== playerId && opponentUsesConnection(gameState, connection, opponent.id)) {
      score += 1;
    }
  }

  // Pass the cells through so buildBridge() charges for and occupies exactly
  // the lane that was scored.
  return { score, action: { ...action, cells } };
}

/**
 * Build a Pagoda.
 * A floor is a permanent piece for majority, scores the island's rate at any
 * festival, pays coins now, and feeds the Empire and Tower goals.
 */
function scorePagoda(gameState, islandId, playerId) {
  const islandState = gameState.islands[islandId];
  const vp = islandVP(gameState, islandId);
  const size = islandState.tile ? islandState.tile.size : null;
  const coinReward = size === 'small' ? 1 : size === 'medium' ? 2 : 3;

  // Festivals cannot be called on starter islands, so a floor there only ever
  // pays coins and goal progress.
  let score = islandState.isStarter ? 0 : vp * FESTIVAL_ODDS;
  score += coinReward * COIN_VP;

  // Majority pressure - the floor may be what unlocks a festival here later.
  if (!islandState.isStarter) {
    const pieces = countIslandPieces(gameState, islandId);
    const mine = pieces[playerId] || 0;
    const best = Object.values(pieces).reduce((max, n) => Math.max(max, n), 0);
    if (mine + 1 >= best) score += 2;
  }

  const myFloors = islandState.pagoda.floors.filter(f => f.playerId === playerId).length;
  if (myFloors === 0) score += goalPressure(gameState, playerId, 'pagodaIslands');
  score += goalPressure(gameState, playerId, 'pagodaHeight');
  score += goalPressure(gameState, playerId, 'coins') * 0.3;

  return score;
}

/**
 * Move 3.
 * getValidActions() reports move3 with no path at all, which the engine rejects
 * and main.js retries forever. Plan the actual moves here, then only offer the
 * action if there is a legal plan.
 */
function scoreMove3(gameState, action, playerId) {
  const plan = planWorkerMoves(gameState, playerId);
  if (!plan) return null;

  return {
    score: plan.value,
    action: { ...action, movements: plan.movements },
  };
}

/** Complete a Public Goal - worth the card's VP plus its stack's reward tile. */
function scorePublicGoal(gameState, stackIndex) {
  const stack = gameState.publicGoalStacks[stackIndex];
  const card = stack && stack.cards[0];
  if (!card) return -Infinity;

  return card.vp + (REWARD_TILE_VP[stack.rewardTile] || 0);
}

/** Complete a Private Goal - the card's VP plus 2 coins or 1 recruited worker. */
function scorePrivateGoal(gameState, action, playerId) {
  const player = gameState.players[playerId];
  const goal = player.privateGoals[action.goalIndex];
  if (!goal) return null;

  // Take the worker when there are workers left to recruit and we are thin on
  // the board, otherwise the coins.
  const onBoard = Object.values(gameState.islands)
    .reduce((n, island) => n + (island.workers[playerId] || 0), 0);
  const takeWorker = player.workersInPersonalSupply > 0 && onBoard < 6;

  return {
    score: (goal.vp || 0) + (takeWorker ? 1.5 : 2 * COIN_VP),
    action: { ...action, reward: takeWorker ? 'worker' : 'coins' },
  };
}

/**
 * How hard the live public goals are pushing us towards a given metric.
 * A near-miss on an 11 VP card is worth steering for; a card we cannot reach
 * this decade is not. Goals whose condition is already met score nothing here -
 * the bot just claims them as its Side Action instead.
 */
function goalPressure(gameState, playerId, metric) {
  let best = 0;

  for (const stack of gameState.publicGoalStacks || []) {
    const card = stack.cards && stack.cards[0];
    if (!card || !card.condition || card.condition.metric !== metric) continue;

    const progress = describeProgress(gameState, playerId, card.condition);
    if (progress.met) continue;

    const gap = Math.max(1, (progress.required || 0) - (progress.current || 0));
    best = Math.max(best, card.vp / (gap + 1));
  }

  return best;
}

// ---------------------------------------------------------------------------
// Worker movement planning
// ---------------------------------------------------------------------------

/**
 * DUPLICATES ENGINE RULE (validateWorkerPath).
 * Plan up to 3 single-hop worker moves that the engine will accept: each hop
 * needs a bridge, the destination must be under its worker cap, and tolls on
 * an opponent's bridge must be affordable. Moves are applied to a local overlay
 * as they are chosen so the plan stays legal as a whole.
 *
 * Single hops only. The rules allow a worker to run the full length of a
 * connected segment; the bot gives that up in exchange for never proposing a
 * path the engine will reject.
 */
export function planWorkerMoves(gameState, playerId, maxMoves = 3) {
  const player = gameState.players[playerId];

  const workers = {};
  for (const islandId in gameState.islands) {
    workers[islandId] = { ...gameState.islands[islandId].workers };
  }

  let coins = player.coins;
  const movements = [];
  let value = 0;

  for (let i = 0; i < maxMoves; i++) {
    const step = bestWorkerStep(gameState, playerId, workers, coins);
    if (!step) break;
    // Always plan the first hop, so move3 stays on the menu and simply scores
    // badly when the board offers nothing worth doing. Extra hops have to earn
    // their place.
    if (i > 0 && step.value <= 0) break;

    workers[step.from][playerId] = (workers[step.from][playerId] || 0) - 1;
    workers[step.to][playerId] = (workers[step.to][playerId] || 0) + 1;
    coins -= step.toll;
    movements.push({ path: [step.from, step.to] });
    value += step.value;
  }

  return movements.length > 0 ? { movements, value } : null;
}

function bestWorkerStep(gameState, playerId, workers, coins) {
  let best = null;

  for (const connection of gameState.board.connections || []) {
    // The engine charges the toll of whichever bridge it finds first on the
    // connection, so mirror that rather than picking the cheapest.
    const bridge = (gameState.bridges || []).find(b => b.connectionId === connection.id);
    if (!bridge) continue;

    const toll = bridge.ownerId === playerId ? 0 : 1;
    if (toll > coins) continue;

    for (const [from, to] of [[connection.from, connection.to], [connection.to, connection.from]]) {
      if ((workers[from][playerId] || 0) <= 0) continue;
      if (!hasRoomForWorker(gameState, workers, to)) continue;

      const value = scoreWorkerStep(gameState, playerId, workers, from, to, toll);
      if (!best || value > best.value) {
        best = { from, to, toll, value };
      }
    }
  }

  return best;
}

function scoreWorkerStep(gameState, playerId, workers, from, to, toll) {
  const mineAtFrom = workers[from][playerId] || 0;
  const mineAtTo = workers[to][playerId] || 0;

  let value = (islandVP(gameState, to) - islandVP(gameState, from)) * FESTIVAL_ODDS;
  value -= toll * COIN_VP;

  // Spreading out opens new islands to build on, and Diversity goals count
  // islands occupied rather than workers held. Only a genuine spread counts:
  // walking the LAST worker off one island onto another leaves the island count
  // exactly where it was, and rewarding that had the bot pacing a lone worker
  // back and forth between two islands for the rest of the game.
  if (mineAtTo === 0 && mineAtFrom > 1) {
    value += 1.5 + goalPressure(gameState, playerId, 'workerIslands');
  }

  // Never walk off an island entirely - presence is what lets us act there.
  if (mineAtFrom === 1) {
    value -= 2;
  }

  return value;
}

/** DUPLICATES ENGINE RULE (worker cap, shared across all players). */
function hasRoomForWorker(gameState, workers, islandId) {
  const islandState = gameState.islands[islandId];
  const size = islandState.tile ? islandState.tile.size : null;
  const sizeInfo = size ? ISLAND_SIZES[size] : null;

  // Starter islands have no size and are uncapped.
  if (!sizeInfo || typeof sizeInfo.workerCap !== 'number') return true;

  const total = Object.values(workers[islandId]).reduce((n, c) => n + (c || 0), 0);
  return total + 1 <= sizeInfo.workerCap;
}

// ---------------------------------------------------------------------------
// Engine mirrors
// ---------------------------------------------------------------------------

function getConnection(gameState, connectionId) {
  const connections = (gameState.board && gameState.board.connections) || [];
  return connections.find(c => c.id === connectionId) || null;
}

/** DUPLICATES ENGINE HELPER getBridgesOnIsland(). */
function getBridgesOnIsland(gameState, islandId) {
  return (gameState.bridges || []).filter(bridge => {
    const connection = getConnection(gameState, bridge.connectionId);
    return connection && (connection.from === islandId || connection.to === islandId);
  });
}

/**
 * Pieces on an island, per player: workers + bridges touching it + pagoda floors.
 * DUPLICATES ENGINE HELPER - the counting half of getIslandMajority().
 */
function countIslandPieces(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  const pieces = {};

  for (const playerId in islandState.workers) {
    pieces[playerId] = (pieces[playerId] || 0) + (islandState.workers[playerId] || 0);
  }

  for (const bridge of getBridgesOnIsland(gameState, islandId)) {
    pieces[bridge.ownerId] = (pieces[bridge.ownerId] || 0) + 1;
  }

  for (const floor of islandState.pagoda.floors) {
    pieces[floor.playerId] = (pieces[floor.playerId] || 0) + 1;
  }

  return pieces;
}

/**
 * DUPLICATES ENGINE RULE getIslandMajority(), which is module-private in
 * game.js. Majority counts workers AND bridges touching the island AND pagoda
 * floors, and TIES QUALIFY - every tied player is a leader. The old bot counted
 * workers only and demanded a strict lead, so it disagreed with the engine and
 * proposed festivals the engine refused.
 *
 * Delete this the moment game.js exports the real one.
 */
function getIslandMajority(gameState, islandId) {
  const pieces = countIslandPieces(gameState, islandId);

  let maxCount = 0;
  for (const playerId in pieces) {
    if (pieces[playerId] > maxCount) maxCount = pieces[playerId];
  }

  const leaders = [];
  if (maxCount > 0) {
    for (const playerId in pieces) {
      if (pieces[playerId] === maxCount) leaders.push(parseInt(playerId, 10));
    }
  }

  return { maxCount, leaders };
}

/**
 * DUPLICATES ENGINE RULE calculateFireflyBonus().
 * The festival caller scores 2 VP per worker - ANY owner's worker - on every
 * island joined to the festival island by a bridge. Workers on the festival
 * island itself do not count; they score the island's base rate instead.
 */
function estimateFireflyBonus(gameState, islandId) {
  const adjacent = new Set();

  for (const bridge of getBridgesOnIsland(gameState, islandId)) {
    const connection = getConnection(gameState, bridge.connectionId);
    adjacent.add(connection.from === islandId ? connection.to : connection.from);
  }

  let bonus = 0;
  for (const otherId of adjacent) {
    bonus += totalWorkers(gameState, otherId) * FESTIVAL.fireflyBonusPerWorker;
  }

  return bonus;
}

function islandVP(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  return (islandState && islandState.tile && islandState.tile.vp) || 0;
}

function totalWorkers(gameState, islandId) {
  const islandState = gameState.islands[islandId];
  if (!islandState) return 0;
  return Object.values(islandState.workers).reduce((n, c) => n + (c || 0), 0);
}

/** Would this connection have been useful to an opponent? */
function opponentUsesConnection(gameState, connection, opponentId) {
  const atFrom = gameState.islands[connection.from].workers[opponentId] || 0;
  const atTo = gameState.islands[connection.to].workers[opponentId] || 0;
  return atFrom > 0 || atTo > 0;
}
